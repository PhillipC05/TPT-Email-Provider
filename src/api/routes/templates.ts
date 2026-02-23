import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDatabase } from '../../database';
import { authenticateApiKey } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { apiLogger } from '../../utils/logger';

const router = Router();

const templateSchema = z.object({
  name: z.string().min(1, 'Template name is required'),
  subject: z.string().min(1, 'Subject is required'),
  text: z.string().optional(),
  html: z.string().optional(),
  variables: z.array(z.string()).default([]),
});

/**
 * GET /api/v1/templates
 * List email templates for the user
 */
router.get('/',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const db = getDatabase();
    
    const templates = db.prepare(`
      SELECT id, name, subject, variables, created_at, updated_at
      FROM templates
      WHERE user_id = ?
      ORDER BY updated_at DESC
    `).all(userId) as Array<{
      id: number;
      name: string;
      subject: string;
      variables: string | null;
      created_at: string;
      updated_at: string;
    }>;
    
    res.json({
      success: true,
      data: {
        templates: templates.map(t => ({
          id: t.id,
          name: t.name,
          subject: t.subject,
          variables: t.variables ? t.variables.split(',') : [],
          createdAt: t.created_at,
          updatedAt: t.updated_at,
        })),
      },
    });
  })
);

/**
 * POST /api/v1/templates
 * Create a new template
 */
router.post('/',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const validated = templateSchema.parse(req.body);
    const userId = req.user!.id;
    
    const db = getDatabase();
    
    // Check if name already exists
    const existing = db.prepare('SELECT id FROM templates WHERE name = ? AND user_id = ?')
      .get(validated.name, userId) as { id: number } | undefined;
    
    if (existing) {
      throw new ApiError('Template name already exists', 409);
    }
    
    // Create template
    const result = db.prepare(`
      INSERT INTO templates (user_id, name, subject, text_content, html_content, variables, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
    `).run(
      userId,
      validated.name,
      validated.subject,
      validated.text || null,
      validated.html || null,
      validated.variables.join(',')
    );
    
    const templateId = result.lastInsertRowid as number;
    
    apiLogger.info('Template created', { userId, templateId, name: validated.name });
    
    res.status(201).json({
      success: true,
      data: {
        id: templateId,
        name: validated.name,
        subject: validated.subject,
        variables: validated.variables,
      },
    });
  })
);

/**
 * GET /api/v1/templates/:id
 * Get a specific template
 */
router.get('/:id',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const templateId = parseInt(req.params.id);
    
    const db = getDatabase();
    
    const template = db.prepare(`
      SELECT * FROM templates WHERE id = ? AND user_id = ?
    `).get(templateId, userId) as {
      id: number;
      name: string;
      subject: string;
      text_content: string | null;
      html_content: string | null;
      variables: string | null;
      created_at: string;
      updated_at: string;
    } | undefined;
    
    if (!template) {
      throw new ApiError('Template not found', 404);
    }
    
    res.json({
      success: true,
      data: {
        id: template.id,
        name: template.name,
        subject: template.subject,
        text: template.text_content,
        html: template.html_content,
        variables: template.variables ? template.variables.split(',') : [],
        createdAt: template.created_at,
        updatedAt: template.updated_at,
      },
    });
  })
);

/**
 * PUT /api/v1/templates/:id
 * Update a template
 */
router.put('/:id',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const validated = templateSchema.parse(req.body);
    const userId = req.user!.id;
    const templateId = parseInt(req.params.id);
    
    const db = getDatabase();
    
    // Check template exists
    const existing = db.prepare('SELECT name FROM templates WHERE id = ? AND user_id = ?')
      .get(templateId, userId) as { name: string } | undefined;
    
    if (!existing) {
      throw new ApiError('Template not found', 404);
    }
    
    // Check name conflict
    if (validated.name !== existing.name) {
      const nameConflict = db.prepare('SELECT id FROM templates WHERE name = ? AND user_id = ? AND id != ?')
        .get(validated.name, userId, templateId) as { id: number } | undefined;
      
      if (nameConflict) {
        throw new ApiError('Template name already exists', 409);
      }
    }
    
    // Update template
    db.prepare(`
      UPDATE templates 
      SET name = ?, subject = ?, text_content = ?, html_content = ?, variables = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      validated.name,
      validated.subject,
      validated.text || null,
      validated.html || null,
      validated.variables.join(','),
      templateId
    );
    
    apiLogger.info('Template updated', { userId, templateId });
    
    res.json({
      success: true,
      data: {
        id: templateId,
        name: validated.name,
        subject: validated.subject,
        variables: validated.variables,
      },
    });
  })
);

/**
 * DELETE /api/v1/templates/:id
 * Delete a template
 */
router.delete('/:id',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const templateId = parseInt(req.params.id);
    
    const db = getDatabase();
    
    const template = db.prepare('SELECT name FROM templates WHERE id = ? AND user_id = ?')
      .get(templateId, userId) as { name: string } | undefined;
    
    if (!template) {
      throw new ApiError('Template not found', 404);
    }
    
    db.prepare('DELETE FROM templates WHERE id = ?').run(templateId);
    
    apiLogger.info('Template deleted', { userId, templateId, name: template.name });
    
    res.json({
      success: true,
      message: 'Template deleted successfully',
    });
  })
);

export { router as templateRouter };
