import { Job } from 'bull';
import * as fs from 'fs';
import * as path from 'path';
import * as simpleParser from 'mailparser';
import { getDatabase } from '../database';
import { config } from '../config';
import { smtpLogger } from '../utils/logger';

// Inbound email job data interface
interface InboundEmailJob {
  from: string;
  to: string[];
  rawContent: string;
  receivedAt: string;
  remoteIp: string;
  messageId: string;
}

/**
 * Process inbound email
 */
export async function processInboundEmail(job: Job<InboundEmailJob>): Promise<void> {
  const { from, to, rawContent, receivedAt, remoteIp, messageId } = job.data;
  
  smtpLogger.info(`Processing inbound email ${messageId} from ${from} to ${to.join(', ')}`);
  
  try {
    // Parse the email
    const parsed = await simpleParser.simpleParser(rawContent);
    
    // Extract recipients that are local
    const localRecipients = to.filter(email => isLocalDomain(email));
    
    if (localRecipients.length === 0) {
      smtpLogger.warn(`No local recipients for email ${messageId}`);
      return;
    }
    
    // Process for each local recipient
    for (const recipient of localRecipients) {
      await deliverToMailbox({
        from,
        to: recipient,
        parsed,
        rawContent,
        receivedAt,
        remoteIp,
        messageId,
      });
    }
    
    smtpLogger.info(`Successfully processed inbound email ${messageId}`);
  } catch (error) {
    smtpLogger.error(`Failed to process inbound email ${messageId}: ${error}`);
    throw error;
  }
}

/**
 * Deliver email to a local mailbox
 */
async function deliverToMailbox(data: {
  from: string;
  to: string;
  parsed: simpleParser.ParsedMail;
  rawContent: string;
  receivedAt: string;
  remoteIp: string;
  messageId: string;
}): Promise<void> {
  const { from, to, parsed, rawContent, receivedAt, remoteIp, messageId } = data;
  
  const db = getDatabase();
  
  // Get user ID for recipient
  const user = getUserByEmail(to);
  if (!user) {
    smtpLogger.warn(`User not found for email ${to}, bouncing`);
    // TODO: Send bounce message
    return;
  }
  
  // Check user quota
  if (!checkUserQuota(user.id)) {
    smtpLogger.warn(`User ${user.id} quota exceeded, bouncing`);
    // TODO: Send quota exceeded bounce
    return;
  }
  
  // Get inbox folder
  const inboxFolder = getInboxFolder(user.id);
  if (!inboxFolder) {
    smtpLogger.error(`Inbox folder not found for user ${user.id}`);
    throw new Error('Inbox folder not found');
  }
  
  // Generate unique filename
  const timestamp = Date.now();
  const randomStr = Math.random().toString(36).substring(2, 15);
  const filename = `${timestamp}.${randomStr}.${messageId}`;
  
  // Store email in maildir format
  const userMaildir = path.join(config.paths.maildir, user.email);
  const newDir = path.join(userMaildir, 'new');
  const curDir = path.join(userMaildir, 'cur');
  
  // Ensure directories exist
  fs.mkdirSync(newDir, { recursive: true });
  fs.mkdirSync(curDir, { recursive: true });
  
  // Write to 'new' directory initially
  const newPath = path.join(newDir, filename);
  fs.writeFileSync(newPath, rawContent);
  
  // Move to 'cur' directory (standard maildir behavior)
  const curPath = path.join(curDir, filename);
  fs.renameSync(newPath, curPath);
  
  // Store attachments if any
  const attachmentPaths: string[] = [];
  if (parsed.attachments && parsed.attachments.length > 0) {
    const attachmentsDir = path.join(config.paths.attachments, user.email);
    fs.mkdirSync(attachmentsDir, { recursive: true });
    
    for (const attachment of parsed.attachments) {
      if (attachment.filename) {
        const attachmentPath = path.join(attachmentsDir, `${timestamp}.${attachment.filename}`);
        fs.writeFileSync(attachmentPath, attachment.content);
        attachmentPaths.push(attachmentPath);
      }
    }
  }
  
  // Insert into database
  const subject = parsed.subject || '(no subject)';
  const fromName = getAddressText(parsed.from) || from;
  const toName = getAddressText(parsed.to) || to;
  const htmlContent = parsed.html || null;
  const textContent = parsed.text || null;
  const size = Buffer.byteLength(rawContent, 'utf8');
  
  const result = db.prepare(`
    INSERT INTO emails (
      user_id, folder_id, message_id, subject, sender, recipient,
      size_bytes, received_at, is_read, is_spam, spam_score,
      html_content, text_content, storage_path, remote_ip
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    user.id,
    inboxFolder.id,
    messageId,
    subject,
    fromName,
    toName,
    size,
    receivedAt,
    0, // is_read
    0, // is_spam
    0, // spam_score
    htmlContent,
    textContent,
    curPath,
    remoteIp
  );
  
  const emailId = result.lastInsertRowid as number;
  
  // Store attachment records
  if (attachmentPaths.length > 0 && parsed.attachments) {
    const attachmentStmt = db.prepare(`
      INSERT INTO attachments (email_id, filename, content_type, size_bytes, storage_path)
      VALUES (?, ?, ?, ?, ?)
    `);
    
    for (let i = 0; i < parsed.attachments.length; i++) {
      const attachment = parsed.attachments[i];
      if (attachment.filename) {
        attachmentStmt.run(
          emailId,
          attachment.filename,
          attachment.contentType,
          attachment.size,
          attachmentPaths[i]
        );
      }
    }
  }
  
  // Update user quota
  updateUserQuota(user.id, size);
  
  // Log delivery
  db.prepare(`
    INSERT INTO delivery_logs (email_id, event_type, timestamp, details, ip_address)
    VALUES (?, ?, ?, ?, ?)
  `).run(emailId, 'delivered', new Date().toISOString(), 'Local delivery', remoteIp);
  
  smtpLogger.info(`Delivered email ${messageId} to user ${user.id}, email ID ${emailId}`);
}

/**
 * Check if domain is local
 */
function isLocalDomain(email: string): boolean {
  const domain = email.split('@')[1]?.toLowerCase();
  return domain === config.PRIMARY_DOMAIN.toLowerCase() || 
         domain === config.DOMAIN.toLowerCase();
}

/**
 * Get user by email
 */
function getUserByEmail(email: string): { id: number; email: string; quota_bytes: number } | null {
  const db = getDatabase();
  const user = db.prepare('SELECT id, email, quota_bytes FROM users WHERE email = ? AND is_active = 1').get(email) as 
    { id: number; email: string; quota_bytes: number } | undefined;
  return user || null;
}

/**
 * Check if user has quota available
 */
function checkUserQuota(userId: number): boolean {
  const db = getDatabase();
  const user = db.prepare('SELECT quota_bytes, used_quota_bytes FROM users WHERE id = ?').get(userId) as 
    { quota_bytes: number; used_quota_bytes: number } | undefined;
  
  if (!user) return false;
  
  // Allow if used < 95% of quota
  return user.used_quota_bytes < (user.quota_bytes * 0.95);
}

/**
 * Get inbox folder for user
 */
function getInboxFolder(userId: number): { id: number; name: string } | null {
  const db = getDatabase();
  const folder = db.prepare('SELECT id, name FROM folders WHERE user_id = ? AND name = ?').get(userId, 'Inbox') as 
    { id: number; name: string } | undefined;
  return folder || null;
}

/**
 * Update user quota
 */
function updateUserQuota(userId: number, size: number): void {
  const db = getDatabase();
  db.prepare('UPDATE users SET used_quota_bytes = used_quota_bytes + ? WHERE id = ?').run(size, userId);
}

/**
 * Get text representation of address object
 */
function getAddressText(address: simpleParser.AddressObject | simpleParser.AddressObject[] | undefined): string | null {
  if (!address) return null;
  
  if (Array.isArray(address)) {
    return address.map(a => a.text).join(', ');
  }
  
  return address.text;
}
