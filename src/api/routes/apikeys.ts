import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDatabase } from '../../database';
import { authenticateApiKey } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { apiLogger } from '../../utils/logger';
import crypto from 'crypto';

const router = Router();

const apiKeySchema = z.object({
  name: z.string().min(1, 'API key name is required'),
  permissions: z.array(z.string()).default(['send_email']),
});

/**
 * GET /api/v1/apikeys
 * List API keys for the user
 */
router.get('/',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const db = getDatabase();
    
    const keys = db.prepare(`
      SELECT id, name, permissions, is_active, last_used_at, created_at
      FROM api_keys
      WHERE user_id = ?
      ORDER BY created_at DESC
    `).all(userId) as Array<{
      id: number;
      name: string;
      permissions: string | null;
      is_active: number;
      last_used_at: string | null;
      created_at: string;
    }>;
    
    res.json({
      success: true,
      data: {
        apiKeys: keys.map(k => ({
          id: k.id,
          name: k.name,
          permissions: k.permissions ? k.permissions.split(',') : ['send_email'],
          isActive: !!k.is_active,
          lastUsedAt: k.last_used_at,
          createdAt: k.created_at,
        })),
      },
    });
  })
);

/**
 * POST /api/v1/apikeys
 * Create a new API key
 */
router.post('/',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const validated = apiKeySchema.parse(req.body);
    const userId = req.user!.id;
    
    const db = getDatabase();
    
    // Generate API key
    const apiKey = `tpt_${crypto.randomBytes(32).toString('hex')}`;
    const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex');
    
    // Create API key record
    const result = db.prepare(`
      INSERT INTO api_keys (user_id, name, key_hash, permissions, is_active, created_at)
      VALUES (?, ?, ?, ?, 1, datetime('now'))
    `).run(
      userId,
      validated.name,
      keyHash,
      validated.permissions.join(',')
    );
    
    const keyId = result.lastInsertRowid as number;
    
    apiLogger.info('API key created', { userId, keyId, name: validated.name });
    
    res.status(201).json({
      success: true,
      message: 'API key created successfully. Copy the key now - it will not be shown again.',
      data: {
        id: keyId,
        name: validated.name,
        apiKey, // Only shown once
        permissions: validated.permissions,
      },
    });
  })
);

/**
 * PUT /api/v1/apikeys/:id
 * Update API key (name, permissions, active status)
 */
router.put('/:id',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const schema = z.object({
      name: z.string().min(1).optional(),
      permissions: z.array(z.string()).optional(),
      isActive: z.boolean().optional(),
    });
    
    const validated = schema.parse(req.body);
    const userId = req.user!.id;
    const keyId = parseInt(req.params.id);
    
    const db = getDatabase();
    
    // Check key exists
    const existing = db.prepare('SELECT name FROM api_keys WHERE id = ? AND user_id = ?')
      .get(keyId, userId) as { name: string } | undefined;
    
    if (!existing) {
      throw new ApiError('API key not found', 404);
    }
    
    // Build update query
    const updates: string[] = [];
    const values: any[] = [];
    
    if (validated.name) {
      updates.push('name = ?');
      values.push(validated.name);
    }
    if (validated.permissions) {
      updates.push('permissions = ?');
      values.push(validated.permissions.join(','));
    }
    if (validated.isActive !== undefined) {
      updates.push('is_active = ?');
      values.push(validated.isActive ? 1 : 0);
    }
    
    if (updates.length === 0) {
      throw new ApiError('No fields to update', 400);
    }
    
    values.push(keyId);
    
    db.prepare(`UPDATE api_keys SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    
    apiLogger.info('API key updated', { userId, keyId });
    
    res.json({
      success: true,
      message: 'API key updated successfully',
    });
  })
);

/**
 * DELETE /api/v1/apikeys/:id
 * Revoke an API key
 */
router.delete('/:id',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const keyId = parseInt(req.params.id);
    
    const db = getDatabase();
    
    const key = db.prepare('SELECT name FROM api_keys WHERE id = ? AND user_id = ?')
      .get(keyId, userId) as { name: string } | undefined;
    
    if (!key) {
      throw new ApiError('API key not found', 404);
    }
    
    db.prepare('DELETE FROM api_keys WHERE id = ?').run(keyId);
    
    apiLogger.info('API key revoked', { userId, keyId, name: key.name });
    
    res.json({
      success: true,
      message: 'API key revoked successfully',
    });
  })
);

export { router as apiKeyRouter };
