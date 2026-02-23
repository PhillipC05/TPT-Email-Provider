/**
 * Email Rules API Routes
 * 
 * Provides endpoints for managing email automation rules
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateJwt } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { rulesEngine } from '../../filters/rules';
import { apiLogger } from '../../utils/logger';

const router = Router();

// Validation schemas
const conditionSchema = z.object({
  field: z.enum(['from', 'to', 'cc', 'subject', 'body', 'attachments', 'size', 'date', 'header']),
  operator: z.enum(['equals', 'contains', 'starts_with', 'ends_with', 'matches', 'exists', 'not_equals', 'not_contains']),
  value: z.string(),
  headerName: z.string().optional(),
});

const actionSchema = z.object({
  type: z.enum([
    'move_to_folder',
    'copy_to_folder',
    'mark_as_read',
    'mark_as_important',
    'delete',
    'forward',
    'auto_reply',
    'label',
    'notify',
    'webhook'
  ]),
  folderId: z.number().optional(),
  forwardTo: z.string().email().optional(),
  replyTemplate: z.string().optional(),
  label: z.string().optional(),
  webhookUrl: z.string().url().optional(),
  notifyMessage: z.string().optional(),
});

const createRuleSchema = z.object({
  name: z.string().min(1).max(100),
  conditions: z.array(conditionSchema).min(1),
  actions: z.array(actionSchema).min(1),
  priority: z.number().min(1).max(100).default(50),
  stopProcessing: z.boolean().default(false),
});

const updateRuleSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  conditions: z.array(conditionSchema).optional(),
  actions: z.array(actionSchema).optional(),
  priority: z.number().min(1).max(100).optional(),
  isActive: z.boolean().optional(),
  stopProcessing: z.boolean().optional(),
});

/**
 * POST /api/v1/rules
 * Create a new email rule
 */
router.post('/',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const validated = createRuleSchema.parse(req.body);

    const ruleId = rulesEngine.createRule(
      req.user!.id,
      validated.name,
      validated.conditions,
      validated.actions,
      {
        priority: validated.priority,
        stopProcessing: validated.stopProcessing,
      }
    );

    apiLogger.info('Rule created', {
      userId: req.user!.id,
      ruleId,
      name: validated.name,
    });

    res.json({
      success: true,
      message: 'Rule created successfully',
      data: {
        id: ruleId,
        name: validated.name,
        conditions: validated.conditions,
        actions: validated.actions,
        priority: validated.priority,
        stopProcessing: validated.stopProcessing,
      },
    });
  })
);

/**
 * GET /api/v1/rules
 * Get all rules for user
 */
router.get('/',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const rules = rulesEngine.getRules(req.user!.id);

    // Get stats for each rule
    const rulesWithStats = rules.map(rule => ({
      ...rule,
      stats: rulesEngine.getRuleStats(rule.id),
    }));

    res.json({
      success: true,
      data: {
        rules: rulesWithStats,
        total: rules.length,
      },
    });
  })
);

/**
 * GET /api/v1/rules/:id
 * Get a specific rule
 */
router.get('/:id',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const ruleId = parseInt(req.params.id);
    const rules = rulesEngine.getRules(req.user!.id);
    const rule = rules.find(r => r.id === ruleId);

    if (!rule) {
      throw new ApiError('Rule not found', 404);
    }

    res.json({
      success: true,
      data: {
        rule: {
          ...rule,
          stats: rulesEngine.getRuleStats(rule.id),
        },
      },
    });
  })
);

/**
 * PUT /api/v1/rules/:id
 * Update a rule
 */
router.put('/:id',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const ruleId = parseInt(req.params.id);
    const validated = updateRuleSchema.parse(req.body);

    const updated = rulesEngine.updateRule(ruleId, req.user!.id, {
      name: validated.name,
      conditions: validated.conditions,
      actions: validated.actions,
      priority: validated.priority,
      isActive: validated.isActive,
      stopProcessing: validated.stopProcessing,
    });

    if (!updated) {
      throw new ApiError('Rule not found or not updated', 404);
    }

    apiLogger.info('Rule updated', {
      userId: req.user!.id,
      ruleId,
    });

    res.json({
      success: true,
      message: 'Rule updated successfully',
    });
  })
);

/**
 * DELETE /api/v1/rules/:id
 * Delete a rule
 */
router.delete('/:id',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const ruleId = parseInt(req.params.id);
    const deleted = rulesEngine.deleteRule(ruleId, req.user!.id);

    if (!deleted) {
      throw new ApiError('Rule not found', 404);
    }

    apiLogger.info('Rule deleted', {
      userId: req.user!.id,
      ruleId,
    });

    res.json({
      success: true,
      message: 'Rule deleted successfully',
    });
  })
);

/**
 * POST /api/v1/rules/:id/test
 * Test a rule against sample data
 */
router.post('/:id/test',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const ruleId = parseInt(req.params.id);
    const { sampleEmail } = req.body;

    const rules = rulesEngine.getRules(req.user!.id);
    const rule = rules.find(r => r.id === ruleId);

    if (!rule) {
      throw new ApiError('Rule not found', 404);
    }

    // Test conditions against sample data
    const matches = rule.conditions.every(condition => {
      let fieldValue: string;
      
      switch (condition.field) {
        case 'from': fieldValue = sampleEmail.from || ''; break;
        case 'to': fieldValue = sampleEmail.to || ''; break;
        case 'subject': fieldValue = sampleEmail.subject || ''; break;
        case 'body': fieldValue = sampleEmail.body || ''; break;
        default: fieldValue = '';
      }

      const fv = fieldValue.toLowerCase();
      const cv = condition.value.toLowerCase();

      switch (condition.operator) {
        case 'equals': return fv === cv;
        case 'contains': return fv.includes(cv);
        case 'starts_with': return fv.startsWith(cv);
        case 'ends_with': return fv.endsWith(cv);
        case 'not_equals': return fv !== cv;
        case 'not_contains': return !fv.includes(cv);
        default: return false;
      }
    });

    res.json({
      success: true,
      data: {
        ruleId,
        ruleName: rule.name,
        matches,
        conditions: rule.conditions,
        actions: rule.actions,
      },
    });
  })
);

/**
 * POST /api/v1/rules/:id/enable
 * Enable a rule
 */
router.post('/:id/enable',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const ruleId = parseInt(req.params.id);
    const updated = rulesEngine.updateRule(ruleId, req.user!.id, { isActive: true });

    if (!updated) {
      throw new ApiError('Rule not found', 404);
    }

    res.json({
      success: true,
      message: 'Rule enabled',
    });
  })
);

/**
 * POST /api/v1/rules/:id/disable
 * Disable a rule
 */
router.post('/:id/disable',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const ruleId = parseInt(req.params.id);
    const updated = rulesEngine.updateRule(ruleId, req.user!.id, { isActive: false });

    if (!updated) {
      throw new ApiError('Rule not found', 404);
    }

    res.json({
      success: true,
      message: 'Rule disabled',
    });
  })
);

/**
 * GET /api/v1/rules/conditions/fields
 * Get available condition fields
 */
router.get('/conditions/fields',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({
      success: true,
      data: {
        fields: [
          { value: 'from', label: 'From', type: 'email' },
          { value: 'to', label: 'To', type: 'email' },
          { value: 'cc', label: 'CC', type: 'email' },
          { value: 'subject', label: 'Subject', type: 'text' },
          { value: 'body', label: 'Body', type: 'text' },
          { value: 'attachments', label: 'Has Attachments', type: 'boolean' },
          { value: 'size', label: 'Size (bytes)', type: 'number' },
          { value: 'date', label: 'Date', type: 'date' },
          { value: 'header', label: 'Custom Header', type: 'text' },
        ],
      },
    });
  })
);

/**
 * GET /api/v1/rules/conditions/operators
 * Get available condition operators
 */
router.get('/conditions/operators',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({
      success: true,
      data: {
        operators: [
          { value: 'equals', label: 'Equals' },
          { value: 'contains', label: 'Contains' },
          { value: 'starts_with', label: 'Starts with' },
          { value: 'ends_with', label: 'Ends with' },
          { value: 'matches', label: 'Matches regex' },
          { value: 'exists', label: 'Exists' },
          { value: 'not_equals', label: 'Does not equal' },
          { value: 'not_contains', label: 'Does not contain' },
        ],
      },
    });
  })
);

/**
 * GET /api/v1/rules/actions/types
 * Get available action types
 */
router.get('/actions/types',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    res.json({
      success: true,
      data: {
        actions: [
          { value: 'move_to_folder', label: 'Move to folder', needsFolder: true },
          { value: 'copy_to_folder', label: 'Copy to folder', needsFolder: true },
          { value: 'mark_as_read', label: 'Mark as read' },
          { value: 'mark_as_important', label: 'Mark as important' },
          { value: 'delete', label: 'Delete' },
          { value: 'forward', label: 'Forward to', needsEmail: true },
          { value: 'auto_reply', label: 'Send auto-reply', needsTemplate: true },
          { value: 'label', label: 'Add label', needsLabel: true },
          { value: 'notify', label: 'Send notification' },
          { value: 'webhook', label: 'Call webhook', needsUrl: true },
        ],
      },
    });
  })
);

export { router as rulesRouter };
