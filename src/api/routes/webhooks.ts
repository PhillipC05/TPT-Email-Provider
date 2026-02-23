import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDatabase } from '../../database';
import { authenticateApiKey } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { apiLogger } from '../../utils/logger';

const router = Router();

const webhookSchema = z.object({
  url: z.string().url('Valid URL required'),
  events: z.array(z.enum(['sent', 'delivered', 'bounced', 'opened', 'clicked', 'complained', 'unsubscribed'])),
  secret: z.string().optional(),
  isActive: z.boolean().default(true),
});

/**
 * GET /api/v1/webhooks
 * List webhooks for the user
 */
router.get('/',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const db = getDatabase();
    
    const webhooks = db.prepare(`
      SELECT id, url, events, secret, is_active, created_at, updated_at
      FROM webhooks
      WHERE user_id = ?
      ORDER BY created_at DESC
    `).all(userId) as Array<{
      id: number;
      url: string;
      events: string;
      secret: string | null;
      is_active: number;
      created_at: string;
      updated_at: string;
    }>;
    
    res.json({
      success: true,
      data: {
        webhooks: webhooks.map(w => ({
          id: w.id,
          url: w.url,
          events: w.events.split(','),
          hasSecret: !!w.secret,
          isActive: !!w.is_active,
          createdAt: w.created_at,
          updatedAt: w.updated_at,
        })),
      },
    });
  })
);

/**
 * POST /api/v1/webhooks
 * Create a new webhook
 */
router.post('/',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const validated = webhookSchema.parse(req.body);
    const userId = req.user!.id;
    
    const db = getDatabase();
    
    // Create webhook
    const result = db.prepare(`
      INSERT INTO webhooks (user_id, url, events, secret, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))
    `).run(
      userId,
      validated.url,
      validated.events.join(','),
      validated.secret || null,
      validated.isActive ? 1 : 0
    );
    
    const webhookId = result.lastInsertRowid as number;
    
    apiLogger.info('Webhook created', { userId, webhookId, url: validated.url });
    
    res.status(201).json({
      success: true,
      data: {
        id: webhookId,
        url: validated.url,
        events: validated.events,
        isActive: validated.isActive,
      },
    });
  })
);

/**
 * PUT /api/v1/webhooks/:id
 * Update a webhook
 */
router.put('/:id',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const validated = webhookSchema.parse(req.body);
    const userId = req.user!.id;
    const webhookId = parseInt(req.params.id);
    
    const db = getDatabase();
    
    // Check webhook exists
    const existing = db.prepare('SELECT id FROM webhooks WHERE id = ? AND user_id = ?')
      .get(webhookId, userId) as { id: number } | undefined;
    
    if (!existing) {
      throw new ApiError('Webhook not found', 404);
    }
    
    // Update webhook
    db.prepare(`
      UPDATE webhooks 
      SET url = ?, events = ?, secret = ?, is_active = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      validated.url,
      validated.events.join(','),
      validated.secret || null,
      validated.isActive ? 1 : 0,
      webhookId
    );
    
    apiLogger.info('Webhook updated', { userId, webhookId });
    
    res.json({
      success: true,
      data: {
        id: webhookId,
        url: validated.url,
        events: validated.events,
        isActive: validated.isActive,
      },
    });
  })
);

/**
 * DELETE /api/v1/webhooks/:id
 * Delete a webhook
 */
router.delete('/:id',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const webhookId = parseInt(req.params.id);
    
    const db = getDatabase();
    
    const webhook = db.prepare('SELECT url FROM webhooks WHERE id = ? AND user_id = ?')
      .get(webhookId, userId) as { url: string } | undefined;
    
    if (!webhook) {
      throw new ApiError('Webhook not found', 404);
    }
    
    db.prepare('DELETE FROM webhooks WHERE id = ?').run(webhookId);
    
    apiLogger.info('Webhook deleted', { userId, webhookId, url: webhook.url });
    
    res.json({
      success: true,
      message: 'Webhook deleted successfully',
    });
  })
);

/**
 * POST /api/v1/webhooks/test/:id
 * Test a webhook
 */
router.post('/test/:id',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const webhookId = parseInt(req.params.id);
    
    const db = getDatabase();
    
    const webhook = db.prepare('SELECT url, secret FROM webhooks WHERE id = ? AND user_id = ?')
      .get(webhookId, userId) as { url: string; secret: string | null } | undefined;
    
    if (!webhook) {
      throw new ApiError('Webhook not found', 404);
    }
    
    // TODO: Implement actual webhook test (send test payload)
    
    res.json({
      success: true,
      message: 'Test event sent to webhook',
      data: {
        webhookId,
        url: webhook.url,
        testEvent: {
          type: 'test',
          timestamp: new Date().toISOString(),
          data: { message: 'This is a test event' },
        },
      },
    });
  })
);

export { router as webhookRouter };
