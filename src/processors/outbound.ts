import { Job } from 'bull';
import { smtpClient, DeliveryResult } from '../servers/smtp/client';
import { getDatabase } from '../database';
import { smtpLogger } from '../utils/logger';
import { outboundQueue, retryQueue } from '../queue';

// Outbound email job data
interface OutboundEmailJob {
  from: string;
  to: string[];
  subject: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  messageId: string;
  userId: number;
  retryCount?: number;
}

/**
 * Process outbound email delivery
 */
export async function processOutboundEmail(job: Job<OutboundEmailJob>): Promise<void> {
  const { from, to, subject, html, text, headers, messageId, userId, retryCount = 0 } = job.data;

  smtpLogger.info(`Processing outbound email ${messageId} from ${from} to ${to.join(', ')}`);

  try {
    // Check if user exists and is active
    const user = getUserById(userId);
    if (!user) {
      throw new Error(`User ${userId} not found`);
    }
    if (!user.is_active) {
      throw new Error(`User ${userId} is not active`);
    }

    // Check sending limits
    if (!checkSendingLimits(userId)) {
      throw new Error('Sending limit exceeded');
    }

    // Send the email
    const results = await smtpClient.sendEmail({
      from,
      to,
      subject,
      html,
      text,
      headers,
      messageId,
    });

    // Process results
    const successful = results.filter(r => r.success);
    const failed = results.filter(r => !r.success);

    smtpLogger.info(`Delivery results for ${messageId}: ${successful.length} succeeded, ${failed.length} failed`);

    // Log delivery results
    for (const result of results) {
      logDeliveryResult(messageId, result, userId);
    }

    // Handle failures
    if (failed.length > 0) {
      const retryableFailures = failed.filter(f => f.retryable);
      const permanentFailures = failed.filter(f => !f.retryable);

      // Retry retryable failures
      if (retryableFailures.length > 0 && retryCount < 5) {
        const retryDelay = calculateRetryDelay(retryCount);
        
        smtpLogger.info(`Scheduling retry for ${retryableFailures.length} recipients in ${retryDelay}ms`);

        await retryQueue.add('retry-outbound', {
          ...job.data,
          to: retryableFailures.map(f => f.recipient),
          retryCount: retryCount + 1,
        }, {
          delay: retryDelay,
        });
      }

      // Handle permanent failures (bounces)
      for (const failure of permanentFailures) {
        await handleBounce(messageId, failure, userId);
      }

      // If all failed, throw error to mark job as failed
      if (successful.length === 0) {
        throw new Error(`All deliveries failed: ${failed.map(f => f.error).join(', ')}`);
      }
    }

    // Update user stats
    updateUserStats(userId, successful.length);

    smtpLogger.info(`Successfully processed outbound email ${messageId}`);

  } catch (error) {
    smtpLogger.error(`Failed to process outbound email ${messageId}: ${error}`);
    
    // If retryable, let Bull handle retry
    if (retryCount < 5) {
      throw error; // Bull will retry based on job options
    } else {
      // Max retries exceeded - handle as permanent failure
      for (const recipient of to) {
        const bounceResult: DeliveryResult = {
          success: false,
          recipient,
          error: (error as Error).message,
          retryable: false,
        };
        await handleBounce(messageId, bounceResult, userId);
      }
    }
  }
}

/**
 * Get user by ID
 */
function getUserById(userId: number): { id: number; email: string; is_active: number; daily_sent: number; max_daily: number } | null {
  const db = getDatabase();
  const user = db.prepare('SELECT id, email, is_active, daily_sent, max_daily FROM users WHERE id = ?').get(userId) as 
    { id: number; email: string; is_active: number; daily_sent: number; max_daily: number } | undefined;
  return user || null;
}

/**
 * Check if user is within sending limits
 */
function checkSendingLimits(userId: number): boolean {
  const db = getDatabase();
  
  // Get today's sent count
  const today = new Date().toISOString().split('T')[0];
  const result = db.prepare(`
    SELECT COUNT(*) as count FROM delivery_logs 
    WHERE user_id = ? AND event_type = 'sent' AND date(timestamp) = ?
  `).get(userId, today) as { count: number };

  const user = getUserById(userId);
  if (!user) return false;

  // Check daily limit (default 200)
  const dailyLimit = user.max_daily || 200;
  return result.count < dailyLimit;
}

/**
 * Calculate retry delay with exponential backoff
 */
function calculateRetryDelay(retryCount: number): number {
  // Exponential backoff: 1min, 5min, 15min, 30min, 1hour
  const delays = [60000, 300000, 900000, 1800000, 3600000];
  return delays[retryCount] || 3600000;
}

/**
 * Log delivery result to database
 */
function logDeliveryResult(messageId: string, result: DeliveryResult, _userId: number): void {
  const db = getDatabase();

  // Get email ID from message ID
  const email = db.prepare('SELECT id FROM emails WHERE message_id = ?').get(messageId) as 
    { id: number } | undefined;

  if (email) {
    db.prepare(`
      INSERT INTO delivery_logs (email_id, event_type, timestamp, details, ip_address)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      email.id,
      result.success ? 'delivered' : 'failed',
      new Date().toISOString(),
      result.error || result.responseMessage || 'Unknown',
      'outbound'
    );
  }

  // Update outbound queue status
  db.prepare(`
    UPDATE outbound_queue 
    SET status = ?, sent_at = ?
    WHERE message_id = ? AND recipient = ?
  `).run(
    result.success ? 'sent' : (result.retryable ? 'retry' : 'failed'),
    result.success ? new Date().toISOString() : null,
    messageId,
    result.recipient
  );
}

/**
 * Handle bounce (permanent failure)
 */
async function handleBounce(
  messageId: string, 
  failure: DeliveryResult,
  _userId: number
): Promise<void> {
  smtpLogger.warn(`Bounce for ${messageId} to ${failure.recipient}: ${failure.error || failure.responseMessage}`);

  const db = getDatabase();

  // Create bounce record
  db.prepare(`
    INSERT INTO bounce_records (email_id, bounce_type, bounce_reason, created_at)
    SELECT id, 'hard', ?, ? FROM emails WHERE message_id = ?
  `).run(failure.error || failure.responseMessage || 'Unknown', new Date().toISOString(), messageId);

  // TODO: Send bounce notification to sender
  // TODO: Add to suppression list if appropriate
  // TODO: Update reputation metrics
}

/**
 * Update user sending statistics
 */
function updateUserStats(userId: number, sentCount: number): void {
  const db = getDatabase();
  
  db.prepare(`
    UPDATE users 
    SET daily_sent = daily_sent + ?, total_sent = total_sent + ?
    WHERE id = ?
  `).run(sentCount, sentCount, userId);
}

/**
 * Process retry queue
 */
export async function processRetryQueue(job: Job<OutboundEmailJob>): Promise<void> {
  smtpLogger.info(`Processing retry for email ${job.data.messageId}`);
  
  // Move back to outbound queue with incremented retry count
  await outboundQueue.add('send-email', {
    ...job.data,
    retryCount: (job.data.retryCount || 0) + 1,
  });
}
