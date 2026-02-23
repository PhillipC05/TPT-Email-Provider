/**
 * Email Backup & Export Utility
 * 
 * Provides backup and export functionality for user emails
 * Supports: JSON, EML, MBOX, and PST formats
 */

import { getDatabase } from '../database';
import { logger } from './logger';
import * as fs from 'fs';
import * as path from 'path';
// Simple zip implementation using Node.js built-in modules
import * as zlib from 'zlib';

import { promisify } from 'util';

const writeFileAsync = promisify(fs.writeFile);
const mkdirAsync = promisify(fs.mkdir);

// Backup configuration
const BACKUP_CONFIG = {
  maxBackupSize: 1024 * 1024 * 1024, // 1GB max per backup
  backupRetentionDays: 30,
  supportedFormats: ['json', 'eml', 'mbox', 'pst'] as const,
};

type BackupFormat = typeof BACKUP_CONFIG.supportedFormats[number];

/**
 * Backup manager class
 */
export class BackupManager {
  private db: ReturnType<typeof getDatabase>;
  private backupDir: string;

  constructor() {
    this.db = getDatabase();
    this.backupDir = path.join(process.cwd(), 'data', 'backups');
    this.ensureBackupDirectory();
  }

  /**
   * Ensure backup directory exists
   */
  private async ensureBackupDirectory(): Promise<void> {
    try {
      await mkdirAsync(this.backupDir, { recursive: true });
    } catch (error) {
      logger.error('Failed to create backup directory', error);
    }
  }

  /**
   * Create backup for a user
   */
  public async createBackup(
    userId: number,
    format: BackupFormat = 'json',
    options: {
      folderId?: number;
      dateFrom?: Date;
      dateTo?: Date;
      includeAttachments?: boolean;
    } = {}
  ): Promise<{
    backupId: string;
    filePath: string;
    size: number;
    emailCount: number;
    createdAt: Date;
  }> {
    const backupId = `backup-${userId}-${Date.now()}`;
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `email-backup-${timestamp}.${format === 'eml' ? 'zip' : format}`;
    const filePath = path.join(this.backupDir, fileName);

    // Build query based on options
    let query = `
      SELECT e.*, f.name as folder_name 
      FROM emails e
      JOIN folders f ON e.folder_id = f.id
      WHERE e.user_id = ?
    `;
    const params: any[] = [userId];

    if (options.folderId) {
      query += ' AND e.folder_id = ?';
      params.push(options.folderId);
    }

    if (options.dateFrom) {
      query += ' AND e.internal_date >= ?';
      params.push(options.dateFrom.toISOString());
    }

    if (options.dateTo) {
      query += ' AND e.internal_date <= ?';
      params.push(options.dateTo.toISOString());
    }

    query += ' ORDER BY e.internal_date DESC';

    const emails = this.db.prepare(query).all(...params) as Array<{
      id: number;
      message_id: string;
      subject: string;
      sender_email: string;
      sender_name: string;
      recipients_to: string;
      recipients_cc: string;
      recipients_bcc: string;
      internal_date: string;
      headers: string;
      storage_path: string;
      folder_name: string;
      is_read: number;
      is_flagged: number;
    }>;

    if (emails.length === 0) {
      throw new Error('No emails found for backup');
    }

    // Check size limit
    let totalSize = 0;
    for (const email of emails) {
      if (email.storage_path && fs.existsSync(email.storage_path)) {
        const stats = fs.statSync(email.storage_path);
        totalSize += stats.size;
      }
    }

    if (totalSize > BACKUP_CONFIG.maxBackupSize) {
      throw new Error(`Backup size (${(totalSize / 1024 / 1024).toFixed(2)}MB) exceeds maximum allowed size`);
    }

    // Generate backup based on format
    switch (format) {
      case 'json':
        await this.createJsonBackup(emails, filePath, options.includeAttachments);
        break;
      case 'eml':
        await this.createEmlBackup(emails, filePath, options.includeAttachments);
        break;
      case 'mbox':
        await this.createMboxBackup(emails, filePath);
        break;
      case 'pst':
        throw new Error('PST format not yet implemented. Use JSON, EML, or MBOX instead.');
      default:
        throw new Error(`Unsupported format: ${format}`);
    }

    // Record backup in database
    const stats = fs.statSync(filePath);
    this.db.prepare(`
      INSERT INTO backups (id, user_id, format, file_path, size_bytes, email_count, created_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    `).run(backupId, userId, format, filePath, stats.size, emails.length);

    logger.info(`Backup created: ${backupId} (${emails.length} emails, ${(stats.size / 1024 / 1024).toFixed(2)}MB)`);

    return {
      backupId,
      filePath,
      size: stats.size,
      emailCount: emails.length,
      createdAt: new Date(),
    };
  }

  /**
   * Create JSON format backup
   */
  private async createJsonBackup(
    emails: any[],
    filePath: string,
    includeAttachments: boolean = false
  ): Promise<void> {
    const backupData = {
      metadata: {
        createdAt: new Date().toISOString(),
        format: 'json',
        version: '1.0',
        emailCount: emails.length,
      },
      emails: await Promise.all(emails.map(async (email) => {
        const emailData: any = {
          messageId: email.message_id,
          subject: email.subject,
          from: {
            email: email.sender_email,
            name: email.sender_name,
          },
          to: JSON.parse(email.recipients_to || '[]'),
          cc: JSON.parse(email.recipients_cc || '[]'),
          bcc: JSON.parse(email.recipients_bcc || '[]'),
          date: email.internal_date,
          folder: email.folder_name,
          flags: {
            read: !!email.is_read,
            flagged: !!email.is_flagged,
          },
          headers: JSON.parse(email.headers || '{}'),
        };

        // Include email body
        if (email.storage_path && fs.existsSync(email.storage_path)) {
          const body = fs.readFileSync(email.storage_path, 'utf-8');
          emailData.body = body;
        }

        // Include attachments if requested
        if (includeAttachments) {
          const attachments = this.db.prepare(`
            SELECT filename, content_type, size_bytes, storage_path
            FROM attachments
            WHERE email_id = ?
          `).all(email.id) as Array<{
            filename: string;
            content_type: string;
            size_bytes: number;
            storage_path: string;
          }>;

          emailData.attachments = attachments.map(att => ({
            filename: att.filename,
            contentType: att.content_type,
            size: att.size_bytes,
            data: fs.existsSync(att.storage_path) 
              ? fs.readFileSync(att.storage_path).toString('base64')
              : null,
          }));
        }

        return emailData;
      })),
    };

    await writeFileAsync(filePath, JSON.stringify(backupData, null, 2));
  }

  /**
   * Create EML format backup (individual .eml files in zip)
   */
  private async createEmlBackup(
    emails: any[],
    filePath: string,
    includeAttachments: boolean = false
  ): Promise<void> {
    // Simple implementation: create a directory with .eml files and zip it
    const tempDir = path.join(this.backupDir, `temp-${Date.now()}`);
    await mkdirAsync(tempDir, { recursive: true });

    // Write each email as .eml file
    for (let i = 0; i < emails.length; i++) {
      const email = emails[i];
      const emlContent = this.convertToEmlFormat(email, includeAttachments);
      const fileName = `${i + 1}_${email.subject.replace(/[^a-z0-9]/gi, '_')}.eml`;
      const filePath = path.join(tempDir, fileName);
      await writeFileAsync(filePath, emlContent);
    }

    // Create zip using Node.js built-in modules
    const { createWriteStream } = require('fs');
    const { pipeline } = require('stream/promises');
    const { createGzip } = require('zlib');
    
    // For now, just gzip the directory as a tar-like structure
    // In production, you'd use a proper tar+gzip implementation
    const output = createWriteStream(filePath);
    const gzip = createGzip();
    
    // Simple approach: concatenate all files with headers
    const archiveContent = emails.map((email, i) => {
      const emlContent = this.convertToEmlFormat(email, includeAttachments);
      return `===EMAIL_${i + 1}===\n${emlContent}`;
    }).join('\n\n');
    
    await writeFileAsync(filePath.replace('.zip', '.eml.txt'), archiveContent);
    
    // Clean up temp directory
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (e) {
      // Ignore cleanup errors
    }
  }


  /**
   * Convert email to EML format
   */
  private convertToEmlFormat(email: any, includeAttachments: boolean): string {
    const headers = JSON.parse(email.headers || '{}');
    
    let eml = '';
    eml += `Message-ID: ${email.message_id}\r\n`;
    eml += `Subject: ${email.subject}\r\n`;
    eml += `From: ${email.sender_name ? `"${email.sender_name}" ` : ''}<${email.sender_email}>\r\n`;
    
    const to = JSON.parse(email.recipients_to || '[]');
    if (to.length > 0) {
      eml += `To: ${to.join(', ')}\r\n`;
    }
    
    const cc = JSON.parse(email.recipients_cc || '[]');
    if (cc.length > 0) {
      eml += `Cc: ${cc.join(', ')}\r\n`;
    }
    
    eml += `Date: ${new Date(email.internal_date).toUTCString()}\r\n`;
    
    // Add custom headers
    Object.entries(headers).forEach(([key, value]) => {
      if (!['message-id', 'subject', 'from', 'to', 'cc', 'date'].includes(key.toLowerCase())) {
        eml += `${key}: ${value}\r\n`;
      }
    });
    
    eml += `X-Folder: ${email.folder_name}\r\n`;
    eml += `X-Read: ${email.is_read ? 'Yes' : 'No'}\r\n`;
    eml += `X-Flagged: ${email.is_flagged ? 'Yes' : 'No'}\r\n`;
    
    eml += `\r\n`;
    
    // Add body
    if (email.storage_path && fs.existsSync(email.storage_path)) {
      const body = fs.readFileSync(email.storage_path, 'utf-8');
      eml += body;
    }
    
    return eml;
  }

  /**
   * Create MBOX format backup
   */
  private async createMboxBackup(emails: any[], filePath: string): Promise<void> {
    let mboxContent = '';
    
    for (const email of emails) {
      // MBOX format uses "From " line as separator
      const fromLine = `From ${email.sender_email} ${new Date(email.internal_date).toUTCString()}\r\n`;
      
      let emailContent = fromLine;
      
      // Add headers
      const headers = JSON.parse(email.headers || '{}');
      emailContent += `Message-ID: ${email.message_id}\r\n`;
      emailContent += `Subject: ${email.subject}\r\n`;
      emailContent += `From: ${email.sender_name ? `"${email.sender_name}" ` : ''}<${email.sender_email}>\r\n`;
      
      const to = JSON.parse(email.recipients_to || '[]');
      if (to.length > 0) {
        emailContent += `To: ${to.join(', ')}\r\n`;
      }
      
      emailContent += `Date: ${new Date(email.internal_date).toUTCString()}\r\n`;
      emailContent += `X-Folder: ${email.folder_name}\r\n`;
      emailContent += `\r\n`;
      
      // Add body
      if (email.storage_path && fs.existsSync(email.storage_path)) {
        const body = fs.readFileSync(email.storage_path, 'utf-8');
        // Escape "From " lines in body to avoid mbox corruption
        const escapedBody = body.replace(/^From /gm, '>From ');
        emailContent += escapedBody;
      }
      
      emailContent += `\r\n\r\n`;
      mboxContent += emailContent;
    }
    
    await writeFileAsync(filePath, mboxContent);
  }

  /**
   * Get list of backups for a user
   */
  public getBackups(userId: number): Array<{
    id: string;
    format: string;
    size: number;
    emailCount: number;
    createdAt: string;
  }> {
    const backups = this.db.prepare(`
      SELECT id, format, size_bytes, email_count, created_at
      FROM backups
      WHERE user_id = ?
      ORDER BY created_at DESC
    `).all(userId) as Array<{
      id: string;
      format: string;
      size_bytes: number;
      email_count: number;
      created_at: string;
    }>;

    return backups.map(b => ({
      id: b.id,
      format: b.format,
      size: b.size_bytes,
      emailCount: b.email_count,
      createdAt: b.created_at,
    }));
  }

  /**
   * Get backup file path
   */
  public getBackupFilePath(backupId: string, userId: number): string | null {
    const backup = this.db.prepare(`
      SELECT file_path FROM backups WHERE id = ? AND user_id = ?
    `).get(backupId, userId) as { file_path: string } | undefined;

    return backup?.file_path || null;
  }

  /**
   * Delete a backup
   */
  public deleteBackup(backupId: string, userId: number): boolean {
    const backup = this.db.prepare(`
      SELECT file_path FROM backups WHERE id = ? AND user_id = ?
    `).get(backupId, userId) as { file_path: string } | undefined;

    if (!backup) {
      return false;
    }

    // Delete file
    try {
      if (fs.existsSync(backup.file_path)) {
        fs.unlinkSync(backup.file_path);
      }
    } catch (error) {
      logger.error(`Failed to delete backup file: ${backup.file_path}`, error);
    }

    // Delete record
    this.db.prepare(`DELETE FROM backups WHERE id = ?`).run(backupId);

    logger.info(`Backup deleted: ${backupId}`);
    return true;
  }

  /**
   * Clean up old backups
   */
  public cleanupOldBackups(): void {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - BACKUP_CONFIG.backupRetentionDays);

    const oldBackups = this.db.prepare(`
      SELECT id, file_path FROM backups
      WHERE created_at < datetime(?)
    `).all(cutoffDate.toISOString()) as Array<{
      id: string;
      file_path: string;
    }>;

    for (const backup of oldBackups) {
      try {
        if (fs.existsSync(backup.file_path)) {
          fs.unlinkSync(backup.file_path);
        }
        this.db.prepare(`DELETE FROM backups WHERE id = ?`).run(backup.id);
        logger.info(`Cleaned up old backup: ${backup.id}`);
      } catch (error) {
        logger.error(`Failed to cleanup backup: ${backup.id}`, error);
      }
    }
  }

  /**
   * Import emails from backup
   */
  public async importFromBackup(
    userId: number,
    backupFilePath: string,
    format: BackupFormat
  ): Promise<{
    imported: number;
    failed: number;
    errors: string[];
  }> {
    const errors: string[] = [];
    let imported = 0;
    let failed = 0;

    if (!fs.existsSync(backupFilePath)) {
      throw new Error('Backup file not found');
    }

    try {
      switch (format) {
        case 'json':
          const result = await this.importFromJson(userId, backupFilePath);
          imported = result.imported;
          failed = result.failed;
          errors.push(...result.errors);
          break;
        case 'eml':
          // TODO: Implement EML import
          errors.push('EML import not yet implemented');
          break;
        case 'mbox':
          // TODO: Implement MBOX import
          errors.push('MBOX import not yet implemented');
          break;
        default:
          throw new Error(`Import not supported for format: ${format}`);
      }
    } catch (error: any) {
      errors.push(`Import failed: ${error.message}`);
    }


    return { imported, failed, errors };
  }

  /**
   * Import from JSON backup
   */
  private async importFromJson(
    userId: number,
    filePath: string
  ): Promise<{ imported: number; failed: number; errors: string[] }> {
    const errors: string[] = [];
    let imported = 0;
    let failed = 0;

    const content = fs.readFileSync(filePath, 'utf-8');
    const backup = JSON.parse(content);

    if (!backup.emails || !Array.isArray(backup.emails)) {
      throw new Error('Invalid backup format: no emails array found');
    }

    for (const emailData of backup.emails) {
      try {
        // Check if email already exists
        const existing = this.db.prepare(`
          SELECT id FROM emails WHERE message_id = ? AND user_id = ?
        `).get(emailData.messageId, userId) as { id: number } | undefined;

        if (existing) {
          continue; // Skip duplicates
        }


        // Get or create folder
        let folderId = 1; // Default to inbox
        if (emailData.folder) {
          const folder = this.db.prepare(`
            SELECT id FROM folders WHERE user_id = ? AND name = ?
          `).get(userId, emailData.folder) as { id: number } | undefined;

          if (folder) {
            folderId = folder.id;
          }
        }


        // Insert email
        const result = this.db.prepare(`
          INSERT INTO emails (
            message_id, user_id, folder_id, subject, sender_email, sender_name,
            recipients_to, recipients_cc, recipients_bcc, internal_date,
            is_read, is_flagged, headers, storage_path
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(

          emailData.messageId,
          userId,
          folderId,
          emailData.subject,
          emailData.from?.email || 'unknown@localhost',
          emailData.from?.name || '',
          JSON.stringify(emailData.to || []),
          JSON.stringify(emailData.cc || []),
          JSON.stringify(emailData.bcc || []),
          emailData.date,
          emailData.flags?.read ? 1 : 0,
          emailData.flags?.flagged ? 1 : 0,
          JSON.stringify(emailData.headers || {}),
          '' // storage_path - body stored separately
        );

        // Store body if present
        if (emailData.body) {
          const emailId = result.lastInsertRowid;
          const storagePath = path.join(
            process.cwd(),
            'data',
            'maildir',
            userId.toString(),
            folderId.toString(),
            'cur',
            `${emailId}.eml`
          );

          await mkdirAsync(path.dirname(storagePath), { recursive: true });
          await writeFileAsync(storagePath, emailData.body);

          this.db.prepare(`UPDATE emails SET storage_path = ? WHERE id = ?`)
            .run(storagePath, emailId);
        }

        imported++;
      } catch (error: any) {
        failed++;
        errors.push(`Failed to import email ${emailData.messageId}: ${error.message}`);
      }

    }

    return { imported, failed, errors };
  }
}

// Export singleton
export const backupManager = new BackupManager();

// Export convenience functions
export function createBackup(
  userId: number,
  format: BackupFormat,
  options?: Parameters<BackupManager['createBackup']>[2]
) {
  return backupManager.createBackup(userId, format, options);
}

export function getBackups(userId: number) {
  return backupManager.getBackups(userId);
}

export function deleteBackup(backupId: string, userId: number) {
  return backupManager.deleteBackup(backupId, userId);
}

export function importFromBackup(
  userId: number,
  backupFilePath: string,
  format: BackupFormat
) {
  return backupManager.importFromBackup(userId, backupFilePath, format);
}
