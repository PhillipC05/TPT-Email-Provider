/**
 * Windows Search Integration API Routes
 * 
 * Provides endpoints for Windows Search integration,
 * email indexing, and search functionality
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateJwt, requireAdmin } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { getDatabase } from '../../database';
import { apiLogger } from '../../utils/logger';
import {
  initializeSearchIntegration,
  registerProtocolHandler,
  unregisterProtocolHandler,
  searchEmails,
  getSearchSuggestions,
  rebuildSearchIndex,
  getSearchStats,
  indexEmailsForSearch,
  handleProtocolUrl,
} from '../../windows/search-integration';

const router = Router();

// Validation schemas
const searchQuerySchema = z.object({
  query: z.string().min(1).max(500),
  limit: z.number().min(1).max(100).default(50),
  folder: z.string().optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
});

/**
 * GET /api/v1/search
 * Search emails (local search)
 */
router.get('/',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const query = (req.query.q as string) || '';
    const limit = parseInt(req.query.limit as string) || 50;

    if (!query || query.length < 2) {
      throw new ApiError('Search query must be at least 2 characters', 400);
    }

    const results = await searchEmails(userId, query, limit);

    res.json({
      success: true,
      data: {
        query,
        results,
        count: results.length,
      },
    });
  })
);

/**
 * GET /api/v1/search/suggestions
 * Get search autocomplete suggestions
 */
router.get('/suggestions',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const partial = (req.query.q as string) || '';

    if (!partial || partial.length < 2) {
      return res.json({
        success: true,
        data: {
          suggestions: [],
        },
      });
    }

    const suggestions = await getSearchSuggestions(userId, partial, 10);

    res.json({
      success: true,
      data: {
        query: partial,
        suggestions,
      },
    });
  })
);

/**
 * POST /api/v1/search/advanced
 * Advanced search with filters
 */
router.post('/advanced',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const validated = searchQuerySchema.parse(req.body);

    const db = getDatabase();

    // Build query dynamically
    let sql = `
      SELECT 
        e.id,
        e.message_id,
        e.subject,
        e.sender_name,
        e.sender_email,
        e.recipients_to,
        e.recipients_cc,
        e.internal_date,
        e.is_read,
        e.is_flagged,
        e.has_attachments,
        e.folder_id,
        f.name as folder_name
      FROM emails e
      JOIN folders f ON e.folder_id = f.id
      WHERE e.user_id = ? AND e.is_deleted = 0
    `;
    
    const params: any[] = [userId];

    // Add text search
    if (validated.query) {
      const searchPattern = `%${validated.query}%`;
      sql += ` AND (
        e.subject LIKE ? OR
        e.sender_email LIKE ? OR
        e.sender_name LIKE ? OR
        e.recipients_to LIKE ? OR
        e.recipients_cc LIKE ?
      )`;
      params.push(searchPattern, searchPattern, searchPattern, searchPattern, searchPattern);
    }

    // Add folder filter
    if (validated.folder) {
      sql += ` AND f.name = ?`;
      params.push(validated.folder);
    }

    // Add date range
    if (validated.dateFrom) {
      sql += ` AND e.internal_date >= ?`;
      params.push(validated.dateFrom);
    }
    if (validated.dateTo) {
      sql += ` AND e.internal_date <= ?`;
      params.push(validated.dateTo);
    }

    // Order and limit
    sql += ` ORDER BY e.internal_date DESC LIMIT ?`;
    params.push(validated.limit);

    const emails = db.prepare(sql).all(...params) as any[];

    res.json({
      success: true,
      data: {
        query: validated.query,
        filters: {
          folder: validated.folder,
          dateFrom: validated.dateFrom,
          dateTo: validated.dateTo,
        },
        results: emails.map(e => ({
          id: e.id,
          messageId: e.message_id,
          subject: e.subject,
          sender: {
            name: e.sender_name,
            email: e.sender_email,
          },
          recipients: {
            to: JSON.parse(e.recipients_to || '[]'),
            cc: JSON.parse(e.recipients_cc || '[]'),
          },
          date: e.internal_date,
          isRead: !!e.is_read,
          isFlagged: !!e.is_flagged,
          hasAttachments: !!e.has_attachments,
          folder: e.folder_name,
        })),
        count: emails.length,
      },
    });
  })
);

/**
 * GET /api/v1/search/stats
 * Get search indexing statistics
 */
router.get('/stats',
  authenticateJwt,
  requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const stats = await getSearchStats();

    if (!stats) {
      throw new ApiError('Failed to retrieve search statistics', 500);
    }

    res.json({
      success: true,
      data: stats,
    });
  })
);

/**
 * POST /api/v1/search/index
 * Trigger manual indexing (admin only)
 */
router.post('/index',
  authenticateJwt,
  requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const { userId, batchSize } = req.body;

    let indexedCount = 0;

    if (userId) {
      // Index specific user
      indexedCount = await indexEmailsForSearch(userId, batchSize || 1000);
    } else {
      // Index all users
      const db = getDatabase();
      const users = db.prepare('SELECT id FROM users WHERE is_active = 1').all() as any[];
      
      for (const user of users) {
        const count = await indexEmailsForSearch(user.id, batchSize || 100);
        indexedCount += count;
      }
    }

    apiLogger.info('Manual search indexing completed', { indexedCount });

    res.json({
      success: true,
      message: `Indexed ${indexedCount} emails`,
      data: {
        indexedCount,
      },
    });
  })
);

/**
 * POST /api/v1/search/rebuild
 * Rebuild entire search index (admin only)
 */
router.post('/rebuild',
  authenticateJwt,
  requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const success = await rebuildSearchIndex();

    if (!success) {
      throw new ApiError('Failed to rebuild search index', 500);
    }

    apiLogger.info('Search index rebuilt');

    res.json({
      success: true,
      message: 'Search index rebuilt successfully',
    });
  })
);

/**
 * POST /api/v1/search/register
 * Register Windows Search protocol handler (admin only)
 */
router.post('/register',
  authenticateJwt,
  requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const success = await registerProtocolHandler();

    if (!success) {
      throw new ApiError('Failed to register protocol handler. Run as administrator.', 500);
    }

    apiLogger.info('Windows Search protocol handler registered');

    res.json({
      success: true,
      message: 'Windows Search protocol handler registered successfully',
    });
  })
);

/**
 * POST /api/v1/search/unregister
 * Unregister Windows Search protocol handler (admin only)
 */
router.post('/unregister',
  authenticateJwt,
  requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const success = await unregisterProtocolHandler();

    if (!success) {
      throw new ApiError('Failed to unregister protocol handler', 500);
    }

    apiLogger.info('Windows Search protocol handler unregistered');

    res.json({
      success: true,
      message: 'Windows Search protocol handler unregistered successfully',
    });
  })
);

/**
 * GET /api/v1/search/protocol-url
 * Handle protocol URL from Windows Search
 */
router.get('/protocol-url',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const url = req.query.url as string;

    if (!url) {
      throw new ApiError('URL parameter required', 400);
    }

    const result = handleProtocolUrl(url);

    if (!result) {
      throw new ApiError('Invalid protocol URL', 400);
    }

    // Get email details
    const db = getDatabase();
    const email = db.prepare(`
      SELECT 
        e.*,
        f.name as folder_name
      FROM emails e
      JOIN folders f ON e.folder_id = f.id
      WHERE e.id = ? AND e.user_id = ?
    `).get(result.id, req.user!.id) as any;

    if (!email) {
      throw new ApiError('Email not found', 404);
    }

    res.json({
      success: true,
      data: {
        type: result.type,
        email: {
          id: email.id,
          messageId: email.message_id,
          subject: email.subject,
          sender: {
            name: email.sender_name,
            email: email.sender_email,
          },
          date: email.internal_date,
          folder: email.folder_name,
        },
      },
    });
  })
);

/**
 * GET /api/v1/search/recent
 * Get recent searches (from user history)
 */
router.get('/recent',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const limit = parseInt(req.query.limit as string) || 10;

    const db = getDatabase();

    // Get recent unique searches from audit logs
    const recent = db.prepare(`
      SELECT DISTINCT details as query, MAX(created_at) as last_searched
      FROM audit_logs
      WHERE user_id = ? AND action = 'search'
      GROUP BY details
      ORDER BY last_searched DESC
      LIMIT ?
    `).all(userId, limit) as any[];

    res.json({
      success: true,
      data: {
        recentSearches: recent.map(r => ({
          query: r.query,
          lastSearched: r.last_searched,
        })),
      },
    });
  })
);

/**
 * GET /api/v1/search/folders
 * Get folder-specific search counts
 */
router.get('/folders',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const query = (req.query.q as string) || '';

    const db = getDatabase();

    const searchPattern = `%${query}%`;

    const folderCounts = db.prepare(`
      SELECT 
        f.name as folder,
        COUNT(*) as count
      FROM emails e
      JOIN folders f ON e.folder_id = f.id
      WHERE e.user_id = ? AND e.is_deleted = 0 AND (
        e.subject LIKE ? OR
        e.sender_email LIKE ? OR
        e.sender_name LIKE ?
      )
      GROUP BY f.name
      ORDER BY count DESC
    `).all(userId, searchPattern, searchPattern, searchPattern) as any[];

    res.json({
      success: true,
      data: {
        query,
        folderBreakdown: folderCounts,
      },
    });
  })
);

export { router as searchRouter };
