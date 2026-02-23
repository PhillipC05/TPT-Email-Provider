import { Router, Request, Response } from 'express';
import { getDatabase } from '../../database';
import { authenticateApiKey } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';

const router = Router();

/**
 * GET /api/v1/stats/dashboard
 * Get dashboard statistics for the authenticated user
 */
router.get('/dashboard',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const db = getDatabase();
    
    // Get email statistics
    const emailStats = db.prepare(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN direction = 'outbound' THEN 1 ELSE 0 END) as sent,
        SUM(CASE WHEN direction = 'inbound' THEN 1 ELSE 0 END) as received,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
        SUM(CASE WHEN DATE(created_at) = DATE('now') THEN 1 ELSE 0 END) as today
      FROM emails
      WHERE user_id = ?
    `).get(userId) as {
      total: number;
      sent: number;
      received: number;
      failed: number;
      today: number;
    };
    
    // Get storage usage
    const storage = db.prepare(`
      SELECT quota_bytes, used_quota_bytes 
      FROM users WHERE id = ?
    `).get(userId) as {
      quota_bytes: number;
      used_quota_bytes: number;
    };
    
    // Get recent activity (last 7 days)
    const activity = db.prepare(`
      SELECT 
        DATE(created_at) as date,
        COUNT(*) as count
      FROM emails
      WHERE user_id = ? AND created_at >= DATE('now', '-7 days')
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `).all(userId) as Array<{ date: string; count: number }>;
    
    res.json({
      success: true,
      data: {
        emails: {
          total: emailStats.total,
          sent: emailStats.sent,
          received: emailStats.received,
          failed: emailStats.failed,
          today: emailStats.today,
        },
        storage: {
          quotaBytes: storage.quota_bytes,
          usedBytes: storage.used_quota_bytes,
          percentage: Math.round((storage.used_quota_bytes / storage.quota_bytes) * 100),
        },
        activity: activity.map(a => ({
          date: a.date,
          count: a.count,
        })),
      },
    });
  })
);

/**
 * GET /api/v1/stats/sending
 * Get sending statistics
 */
router.get('/sending',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const db = getDatabase();
    
    // Get daily sending stats for last 30 days
    const dailyStats = db.prepare(`
      SELECT 
        DATE(created_at) as date,
        COUNT(*) as sent,
        SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) as delivered,
        SUM(CASE WHEN status = 'bounced' THEN 1 ELSE 0 END) as bounced,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
      FROM emails
      WHERE user_id = ? AND direction = 'outbound' 
        AND created_at >= DATE('now', '-30 days')
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `).all(userId) as Array<{
      date: string;
      sent: number;
      delivered: number;
      bounced: number;
      failed: number;
    }>;
    
    // Get overall delivery rate
    const overall = db.prepare(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) as delivered
      FROM emails
      WHERE user_id = ? AND direction = 'outbound'
    `).get(userId) as { total: number; delivered: number };
    
    const deliveryRate = overall.total > 0 
      ? Math.round((overall.delivered / overall.total) * 100) 
      : 0;
    
    res.json({
      success: true,
      data: {
        daily: dailyStats.map(d => ({
          date: d.date,
          sent: d.sent,
          delivered: d.delivered,
          bounced: d.bounced,
          failed: d.failed,
        })),
        summary: {
          totalSent: overall.total,
          totalDelivered: overall.delivered,
          deliveryRate: `${deliveryRate}%`,
        },
      },
    });
  })
);

export { router as statsRouter };
