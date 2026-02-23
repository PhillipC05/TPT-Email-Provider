/**
 * Backup API Routes
 * 
 * Provides endpoints for email backup and restore operations
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateJwt } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { backupManager } from '../../utils/backup';
import { apiLogger } from '../../utils/logger';
import * as path from 'path';

const router = Router();

// Validation schemas
const createBackupSchema = z.object({
  format: z.enum(['json', 'eml', 'mbox']).default('json'),
  folderId: z.number().optional(),
  dateFrom: z.string().datetime().optional(),
  dateTo: z.string().datetime().optional(),
  includeAttachments: z.boolean().default(false),
});

const importBackupSchema = z.object({
  backupId: z.string(),
  format: z.enum(['json', 'eml', 'mbox']),
});

/**
 * POST /api/v1/backups
 * Create a new backup
 */
router.post('/',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const validated = createBackupSchema.parse(req.body);

    const result = await backupManager.createBackup(
      req.user!.id,
      validated.format,
      {
        folderId: validated.folderId,
        dateFrom: validated.dateFrom ? new Date(validated.dateFrom) : undefined,
        dateTo: validated.dateTo ? new Date(validated.dateTo) : undefined,
        includeAttachments: validated.includeAttachments,
      }
    );

    apiLogger.info('Backup created', {
      userId: req.user!.id,
      backupId: result.backupId,
      format: validated.format,
      emailCount: result.emailCount,
    });

    res.json({
      success: true,
      message: 'Backup created successfully',
      data: {
        backupId: result.backupId,
        format: validated.format,
        size: result.size,
        emailCount: result.emailCount,
        createdAt: result.createdAt,
      },
    });
  })
);

/**
 * GET /api/v1/backups
 * List all backups for user
 */
router.get('/',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const backups = backupManager.getBackups(req.user!.id);

    res.json({
      success: true,
      data: {
        backups: backups.map(b => ({
          id: b.id,
          format: b.format,
          size: b.size,
          sizeFormatted: formatBytes(b.size),
          emailCount: b.emailCount,
          createdAt: b.createdAt,
        })),
        total: backups.length,
      },
    });
  })
);

/**
 * GET /api/v1/backups/:id/download
 * Download a backup file
 */
router.get('/:id/download',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const backupId = req.params.id;
    const filePath = backupManager.getBackupFilePath(backupId, req.user!.id);

    if (!filePath) {
      throw new ApiError('Backup not found', 404);
    }

    const fileName = path.basename(filePath);

    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.sendFile(filePath, { root: process.cwd() });
  })
);

/**
 * POST /api/v1/backups/:id/restore
 * Restore emails from backup
 */
router.post('/:id/restore',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const backupId = req.params.id;
    const validated = importBackupSchema.parse(req.body);

    const filePath = backupManager.getBackupFilePath(backupId, req.user!.id);
    if (!filePath) {
      throw new ApiError('Backup not found', 404);
    }

    const result = await backupManager.importFromBackup(
      req.user!.id,
      filePath,
      validated.format
    );

    apiLogger.info('Backup restored', {
      userId: req.user!.id,
      backupId,
      imported: result.imported,
      failed: result.failed,
    });

    res.json({
      success: true,
      message: 'Backup restored',
      data: {
        imported: result.imported,
        failed: result.failed,
        errors: result.errors.slice(0, 10), // Limit errors in response
      },
    });
  })
);

/**
 * DELETE /api/v1/backups/:id
 * Delete a backup
 */
router.delete('/:id',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const backupId = req.params.id;
    const deleted = backupManager.deleteBackup(backupId, req.user!.id);

    if (!deleted) {
      throw new ApiError('Backup not found', 404);
    }

    res.json({
      success: true,
      message: 'Backup deleted',
    });
  })
);

/**
 * POST /api/v1/backups/cleanup
 * Clean up old backups (admin only)
 */
router.post('/cleanup',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.user!.isAdmin) {
      throw new ApiError('Admin access required', 403);
    }

    backupManager.cleanupOldBackups();

    res.json({
      success: true,
      message: 'Old backups cleaned up',
    });
  })
);

/**
 * Format bytes to human readable string
 */
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

export { router as backupRouter };
