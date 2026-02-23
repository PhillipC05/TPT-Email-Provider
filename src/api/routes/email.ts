import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDatabase } from '../../database';
import { authenticateApiKey, requirePermission } from '../middleware/auth';
import { emailRateLimiter } from '../middleware/rateLimiter';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { apiLogger } from '../../utils/logger';
import { outboundQueue } from '../../queue';


const router = Router();

// Validation schemas
const sendEmailSchema = z.object({
  to: z.union([z.string().email(), z.array(z.string().email())]),
  subject: z.string().min(1, 'Subject is required'),
  text: z.string().optional(),
  html: z.string().optional(),
  from: z.string().email().optional(),
  replyTo: z.string().email().optional(),
  cc: z.union([z.string().email(), z.array(z.string().email())]).optional(),
  bcc: z.union([z.string().email(), z.array(z.string().email())]).optional(),
  attachments: z.array(z.object({
    filename: z.string(),
    content: z.string(), // base64 encoded
    contentType: z.string().optional(),
  })).optional(),
});

/**
 * POST /api/v1/emails/send
 * Send an email via API
 */
router.post('/send', 
  authenticateApiKey, 
  requirePermission('send_email'),
  emailRateLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    // Validate request
    const validated = sendEmailSchema.parse(req.body);
    
    const userId = req.user!.id;
    const userEmail = req.user!.email;
    
    // Normalize recipients
    const to = Array.isArray(validated.to) ? validated.to : [validated.to];
    const cc = validated.cc ? (Array.isArray(validated.cc) ? validated.cc : [validated.cc]) : [];
    const bcc = validated.bcc ? (Array.isArray(validated.bcc) ? validated.bcc : [validated.bcc]) : [];
    
    // Validate at least one recipient
    if (to.length === 0 && cc.length === 0 && bcc.length === 0) {
      throw new ApiError('At least one recipient is required', 400);
    }
    
    // Use user's email as from if not specified
    const from = validated.from || userEmail;
    
    // Queue email for sending
    const job = await outboundQueue.add('send-email', {
      userId,
      from,
      to,
      cc,
      bcc,
      subject: validated.subject,
      text: validated.text,
      html: validated.html,
      replyTo: validated.replyTo,
      attachments: validated.attachments,
      ipAddress: req.ip,
    });
    
    apiLogger.info('Email queued for sending', {
      userId,
      jobId: job.id,
      to: to.length,
      subject: validated.subject,
    });
    
    res.status(202).json({
      success: true,
      message: 'Email queued for delivery',
      data: {
        messageId: job.id,
        status: 'queued',
        to: to.length,
        cc: cc.length,
        bcc: bcc.length,
        rateLimit: (req as any).rateLimit,
      },
    });
  })
);

/**
 * GET /api/v1/emails/sent
 * List sent emails for the authenticated user
 */
router.get('/sent',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    
    // Query parameters
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const offset = (page - 1) * limit;
    
    const db = getDatabase();
    
    // Get total count
    const countResult = db.prepare(`
      SELECT COUNT(*) as total FROM emails 
      WHERE user_id = ? AND direction = 'outbound'
    `).get(userId) as { total: number };
    
    // Get emails
    const emails = db.prepare(`
      SELECT 
        e.id, e.message_id, e.subject, e.recipient, e.size_bytes,
        e.status, e.created_at, e.sent_at,
        dl.event_type as last_event, dl.timestamp as last_event_at
      FROM emails e
      LEFT JOIN delivery_logs dl ON e.id = dl.email_id 
        AND dl.id = (SELECT MAX(id) FROM delivery_logs WHERE email_id = e.id)
      WHERE e.user_id = ? AND e.direction = 'outbound'
      ORDER BY e.created_at DESC
      LIMIT ? OFFSET ?
    `).all(userId, limit, offset) as Array<{
      id: number;
      message_id: string;
      subject: string;
      recipient: string;
      size_bytes: number;
      status: string;
      created_at: string;
      sent_at: string | null;
      last_event: string | null;
      last_event_at: string | null;
    }>;
    
    res.json({
      success: true,
      data: {
        emails: emails.map(e => ({
          id: e.id,
          messageId: e.message_id,
          subject: e.subject,
          recipient: e.recipient,
          sizeBytes: e.size_bytes,
          status: e.status,
          createdAt: e.created_at,
          sentAt: e.sent_at,
          lastEvent: e.last_event,
          lastEventAt: e.last_event_at,
        })),
        pagination: {
          page,
          limit,
          total: countResult.total,
          pages: Math.ceil(countResult.total / limit),
        },
      },
    });
  })
);

/**
 * GET /api/v1/emails/sent/:id
 * Get details of a specific sent email
 */
router.get('/sent/:id',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const emailId = parseInt(req.params.id);
    
    if (isNaN(emailId)) {
      throw new ApiError('Invalid email ID', 400);
    }
    
    const db = getDatabase();
    
    // Get email details
    const email = db.prepare(`
      SELECT * FROM emails 
      WHERE id = ? AND user_id = ? AND direction = 'outbound'
    `).get(emailId, userId) as {
      id: number;
      message_id: string;
      subject: string;
      sender: string;
      recipient: string;
      size_bytes: number;
      status: string;
      created_at: string;
      sent_at: string | null;
      html_content: string | null;
      text_content: string | null;
    } | undefined;
    
    if (!email) {
      throw new ApiError('Email not found', 404);
    }
    
    // Get delivery logs
    const logs = db.prepare(`
      SELECT event_type, timestamp, details, ip_address
      FROM delivery_logs
      WHERE email_id = ?
      ORDER BY timestamp ASC
    `).all(emailId) as Array<{
      event_type: string;
      timestamp: string;
      details: string;
      ip_address: string;
    }>;
    
    res.json({
      success: true,
      data: {
        email: {
          id: email.id,
          messageId: email.message_id,
          subject: email.subject,
          from: email.sender,
          to: email.recipient,
          sizeBytes: email.size_bytes,
          status: email.status,
          createdAt: email.created_at,
          sentAt: email.sent_at,
          textPreview: email.text_content ? email.text_content.substring(0, 500) : null,
        },
        deliveryLogs: logs.map(l => ({
          event: l.event_type,
          timestamp: l.timestamp,
          details: l.details,
          ipAddress: l.ip_address,
        })),
      },
    });
  })
);

/**
 * GET /api/v1/emails/status/:messageId
 * Check delivery status by message ID
 */
router.get('/status/:messageId',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const messageId = req.params.messageId;
    
    const db = getDatabase();
    
    // Find email by message ID
    const email = db.prepare(`
      SELECT id, status, created_at, sent_at FROM emails 
      WHERE message_id = ? AND user_id = ?
    `).get(messageId, userId) as {
      id: number;
      status: string;
      created_at: string;
      sent_at: string | null;
    } | undefined;
    
    if (!email) {
      throw new ApiError('Message not found', 404);
    }
    
    // Get latest delivery log
    const latestLog = db.prepare(`
      SELECT event_type, timestamp, details
      FROM delivery_logs
      WHERE email_id = ?
      ORDER BY timestamp DESC
      LIMIT 1
    `).get(email.id) as {
      event_type: string;
      timestamp: string;
      details: string;
    } | undefined;
    
    res.json({
      success: true,
      data: {
        messageId,
        status: email.status,
        createdAt: email.created_at,
        sentAt: email.sent_at,
        lastEvent: latestLog ? {
          type: latestLog.event_type,
          timestamp: latestLog.timestamp,
          details: latestLog.details,
        } : null,
      },
    });
  })
);

export { router as emailRouter };
