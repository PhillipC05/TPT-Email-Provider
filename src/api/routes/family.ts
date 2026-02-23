/**
 * Family Account Management API Routes
 * 
 * Provides multi-user family support with parental controls,
 * shared resources, and quota management
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateJwt, requireAdmin } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { getDatabase } from '../../database';
import { apiLogger } from '../../utils/logger';
import * as bcrypt from 'bcrypt';

const router = Router();

// Validation schemas
const createFamilyMemberSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(1).max(100),
  password: z.string().min(8),
  role: z.enum(['admin', 'user', 'child']).default('user'),
  quotaBytes: z.number().min(0).default(1073741824), // 1GB default
  parentalControls: z.object({
    contentFilter: z.boolean().default(false),
    timeRestrictions: z.boolean().default(false),
    allowedSenders: z.array(z.string()).optional(),
    blockedSenders: z.array(z.string()).optional(),
  }).optional(),
});

const updateFamilyMemberSchema = z.object({
  fullName: z.string().min(1).max(100).optional(),
  role: z.enum(['admin', 'user', 'child']).optional(),
  isActive: z.boolean().optional(),
  quotaBytes: z.number().min(0).optional(),
  parentalControls: z.object({
    contentFilter: z.boolean().optional(),
    timeRestrictions: z.boolean().optional(),
    allowedSenders: z.array(z.string()).optional(),
    blockedSenders: z.array(z.string()).optional(),
  }).optional(),
});

/**
 * GET /api/v1/family
 * Get family account information
 */
router.get('/',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const userId = req.user!.id;

    // Check if user is a family admin
    const user = db.prepare(`
      SELECT id, email, full_name, is_admin, parent_id, quota_bytes, used_bytes
      FROM users WHERE id = ?
    `).get(userId) as any;

    if (!user) {
      throw new ApiError('User not found', 404);
    }

    // If user has a parent, they're a family member - get family info from parent
    const familyAdminId = user.parent_id || user.id;
    const isAdmin = user.parent_id === null;

    // Get family admin details
    const familyAdmin = db.prepare(`
      SELECT id, email, full_name, quota_bytes, used_bytes
      FROM users WHERE id = ?
    `).get(familyAdminId) as any;

    // Get all family members
    const members = db.prepare(`
      SELECT 
        u.id, u.email, u.full_name, u.is_active, u.quota_bytes, u.used_bytes,
        u.created_at, u.last_login_at,
        CASE 
          WHEN u.id = ? THEN 'admin'
          WHEN u.parent_id = ? THEN 'member'
          ELSE 'guest'
        END as role
      FROM users u
      WHERE u.id = ? OR u.parent_id = ?
      ORDER BY u.created_at ASC
    `).all(familyAdminId, familyAdminId, familyAdminId, familyAdminId) as any[];

    // Get shared resources
    const sharedFolders = db.prepare(`
      SELECT id, name, created_at
      FROM folders
      WHERE user_id = ? AND name LIKE 'Shared%'
    `).all(familyAdminId) as any[];

    res.json({
      success: true,
      data: {
        family: {
          admin: {
            id: familyAdmin.id,
            email: familyAdmin.email,
            name: familyAdmin.full_name,
          },
          totalQuota: familyAdmin.quota_bytes,
          usedQuota: familyAdmin.used_bytes,
          memberCount: members.length,
        },
        members: members.map(m => ({
          id: m.id,
          email: m.email,
          name: m.full_name,
          role: m.role,
          isActive: !!m.is_active,
          quotaBytes: m.quota_bytes,
          usedBytes: m.used_bytes,
          createdAt: m.created_at,
          lastLoginAt: m.last_login_at,
        })),
        sharedResources: {
          folders: sharedFolders,
        },
        isAdmin: isAdmin && user.is_admin,
      },
    });
  })
);

/**
 * POST /api/v1/family/members
 * Add a new family member (admin only)
 */
router.post('/members',
  authenticateJwt,
  requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const adminId = req.user!.id;
    const validated = createFamilyMemberSchema.parse(req.body);

    // Check if email already exists
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(validated.email);
    if (existing) {
      throw new ApiError('Email already registered', 409);
    }

    // Hash password
    const passwordHash = await bcrypt.hash(validated.password, 10);

    // Create family member
    const result = db.prepare(`
      INSERT INTO users (
        email, password_hash, full_name, parent_id, quota_bytes, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))
    `).run(
      validated.email,
      passwordHash,
      validated.fullName,
      adminId,
      validated.quotaBytes
    );

    const memberId = result.lastInsertRowid;

    // Create default folders for new member
    const defaultFolders = ['Inbox', 'Sent', 'Drafts', 'Trash', 'Spam'];
    const folderStmt = db.prepare(`
      INSERT INTO folders (user_id, name, uid_validity, created_at)
      VALUES (?, ?, ?, datetime('now'))
    `);

    defaultFolders.forEach((folder, index) => {
      folderStmt.run(memberId, folder, Date.now() + index);
    });

    // Store parental controls if provided
    if (validated.parentalControls && validated.role === 'child') {
      db.prepare(`
        INSERT INTO parental_controls (
          user_id, content_filter, time_restrictions, allowed_senders, blocked_senders, created_at
        ) VALUES (?, ?, ?, ?, ?, datetime('now'))
      `).run(
        memberId,
        validated.parentalControls.contentFilter ? 1 : 0,
        validated.parentalControls.timeRestrictions ? 1 : 0,
        JSON.stringify(validated.parentalControls.allowedSenders || []),
        JSON.stringify(validated.parentalControls.blockedSenders || [])
      );
    }

    apiLogger.info('Family member created', {
      adminId,
      memberId,
      email: validated.email,
      role: validated.role,
    });

    res.json({
      success: true,
      message: 'Family member added successfully',
      data: {
        id: memberId,
        email: validated.email,
        name: validated.fullName,
        role: validated.role,
      },
    });
  })
);

/**
 * GET /api/v1/family/members/:id
 * Get specific family member details
 */
router.get('/members/:id',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const adminId = req.user!.id;
    const memberId = parseInt(req.params.id);

    // Verify member belongs to this family
    const member = db.prepare(`
      SELECT u.*, 
        CASE WHEN pc.id IS NOT NULL THEN json_object(
          'contentFilter', pc.content_filter,
          'timeRestrictions', pc.time_restrictions,
          'allowedSenders', pc.allowed_senders,
          'blockedSenders', pc.blocked_senders
        ) ELSE NULL END as parental_controls
      FROM users u
      LEFT JOIN parental_controls pc ON u.id = pc.user_id
      WHERE u.id = ? AND (u.parent_id = ? OR u.id = ?)
    `).get(memberId, adminId, adminId) as any;

    if (!member) {
      throw new ApiError('Family member not found', 404);
    }

    res.json({
      success: true,
      data: {
        member: {
          id: member.id,
          email: member.email,
          name: member.full_name,
          isActive: !!member.is_active,
          quotaBytes: member.quota_bytes,
          usedBytes: member.used_bytes,
          createdAt: member.created_at,
          lastLoginAt: member.last_login_at,
          parentalControls: member.parental_controls ? JSON.parse(member.parental_controls) : null,
        },
      },
    });
  })
);

/**
 * PUT /api/v1/family/members/:id
 * Update family member (admin only)
 */
router.put('/members/:id',
  authenticateJwt,
  requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const adminId = req.user!.id;
    const memberId = parseInt(req.params.id);
    const validated = updateFamilyMemberSchema.parse(req.body);

    // Verify member belongs to this family
    const member = db.prepare(`
      SELECT id FROM users WHERE id = ? AND parent_id = ?
    `).get(memberId, adminId);

    if (!member) {
      throw new ApiError('Family member not found', 404);
    }

    // Build update query
    const updates: string[] = [];
    const values: any[] = [];

    if (validated.fullName !== undefined) {
      updates.push('full_name = ?');
      values.push(validated.fullName);
    }
    if (validated.role !== undefined) {
      updates.push('role = ?');
      values.push(validated.role);
    }
    if (validated.isActive !== undefined) {
      updates.push('is_active = ?');
      values.push(validated.isActive ? 1 : 0);
    }
    if (validated.quotaBytes !== undefined) {
      updates.push('quota_bytes = ?');
      values.push(validated.quotaBytes);
    }

    if (updates.length > 0) {
      updates.push('updated_at = datetime("now")');
      values.push(memberId);
      
      db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    }

    // Update parental controls if provided
    if (validated.parentalControls !== undefined) {
      const pc = validated.parentalControls;
      const existingPc = db.prepare('SELECT id FROM parental_controls WHERE user_id = ?').get(memberId);
      
      if (existingPc) {
        db.prepare(`
          UPDATE parental_controls SET
            content_filter = ?,
            time_restrictions = ?,
            allowed_senders = ?,
            blocked_senders = ?,
            updated_at = datetime('now')
          WHERE user_id = ?
        `).run(
          pc.contentFilter ? 1 : 0,
          pc.timeRestrictions ? 1 : 0,
          JSON.stringify(pc.allowedSenders || []),
          JSON.stringify(pc.blockedSenders || []),
          memberId
        );
      } else {
        db.prepare(`
          INSERT INTO parental_controls (
            user_id, content_filter, time_restrictions, allowed_senders, blocked_senders, created_at
          ) VALUES (?, ?, ?, ?, ?, datetime('now'))
        `).run(
          memberId,
          pc.contentFilter ? 1 : 0,
          pc.timeRestrictions ? 1 : 0,
          JSON.stringify(pc.allowedSenders || []),
          JSON.stringify(pc.blockedSenders || [])
        );
      }
    }

    apiLogger.info('Family member updated', { adminId, memberId });

    res.json({
      success: true,
      message: 'Family member updated successfully',
    });
  })
);

/**
 * DELETE /api/v1/family/members/:id
 * Remove family member (admin only)
 */
router.delete('/members/:id',
  authenticateJwt,
  requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const adminId = req.user!.id;
    const memberId = parseInt(req.params.id);

    // Verify member belongs to this family and is not the admin
    const member = db.prepare(`
      SELECT id, parent_id FROM users WHERE id = ? AND parent_id = ?
    `).get(memberId, adminId);

    if (!member) {
      throw new ApiError('Family member not found', 404);
    }

    // Delete member (cascade will handle related data)
    db.prepare('DELETE FROM users WHERE id = ?').run(memberId);

    apiLogger.info('Family member removed', { adminId, memberId });

    res.json({
      success: true,
      message: 'Family member removed successfully',
    });
  })
);

/**
 * POST /api/v1/family/shared-folders
 * Create a shared folder (admin only)
 */
router.post('/shared-folders',
  authenticateJwt,
  requireAdmin,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const adminId = req.user!.id;
    const { name } = req.body;

    if (!name || typeof name !== 'string') {
      throw new ApiError('Folder name required', 400);
    }

    // Create shared folder
    const result = db.prepare(`
      INSERT INTO folders (user_id, name, uid_validity, created_at)
      VALUES (?, ?, ?, datetime('now'))
    `).run(adminId, `Shared/${name}`, Date.now());

    const folderId = result.lastInsertRowid;

    apiLogger.info('Shared folder created', { adminId, folderId, name });

    res.json({
      success: true,
      message: 'Shared folder created successfully',
      data: {
        id: folderId,
        name: `Shared/${name}`,
      },
    });
  })
);

/**
 * GET /api/v1/family/usage
 * Get family usage statistics
 */
router.get('/usage',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const userId = req.user!.id;

    // Get family admin ID
    const user = db.prepare('SELECT parent_id FROM users WHERE id = ?').get(userId) as any;
    const familyAdminId = user?.parent_id || userId;

    // Get usage by member
    const usage = db.prepare(`
      SELECT 
        u.id,
        u.email,
        u.full_name,
        u.quota_bytes,
        u.used_bytes,
        (SELECT COUNT(*) FROM emails WHERE user_id = u.id) as email_count,
        (SELECT COUNT(*) FROM emails WHERE user_id = u.id AND internal_date >= date('now', '-30 days')) as recent_emails
      FROM users u
      WHERE u.id = ? OR u.parent_id = ?
      ORDER BY u.used_bytes DESC
    `).all(familyAdminId, familyAdminId) as any[];

    // Calculate totals
    const totalQuota = usage.reduce((sum, u) => sum + u.quota_bytes, 0);
    const totalUsed = usage.reduce((sum, u) => sum + u.used_bytes, 0);
    const totalEmails = usage.reduce((sum, u) => sum + u.email_count, 0);

    res.json({
      success: true,
      data: {
        summary: {
          totalMembers: usage.length,
          totalQuota,
          totalUsed,
          totalEmails,
          usagePercent: totalQuota > 0 ? ((totalUsed / totalQuota) * 100).toFixed(2) : '0.00',
        },
        members: usage.map(u => ({
          id: u.id,
          email: u.email,
          name: u.full_name,
          quotaBytes: u.quota_bytes,
          usedBytes: u.used_bytes,
          usagePercent: u.quota_bytes > 0 ? ((u.used_bytes / u.quota_bytes) * 100).toFixed(2) : '0.00',
          emailCount: u.email_count,
          recentEmails: u.recent_emails,
        })),
      },
    });
  })
);

/**
 * GET /api/v1/family/activity
 * Get family activity log
 */
router.get('/activity',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const userId = req.user!.id;
    const limit = parseInt(req.query.limit as string) || 50;

    // Get family admin ID
    const user = db.prepare('SELECT parent_id FROM users WHERE id = ?').get(userId) as any;
    const familyAdminId = user?.parent_id || userId;

    // Get activity for all family members
    const activity = db.prepare(`
      SELECT 
        al.id,
        al.action,
        al.resource_type,
        al.details,
        al.ip_address,
        al.created_at,
        u.email as user_email,
        u.full_name as user_name
      FROM audit_logs al
      JOIN users u ON al.user_id = u.id
      WHERE u.id = ? OR u.parent_id = ?
      ORDER BY al.created_at DESC
      LIMIT ?
    `).all(familyAdminId, familyAdminId, limit) as any[];

    res.json({
      success: true,
      data: {
        activity: activity.map(a => ({
          id: a.id,
          action: a.action,
          resourceType: a.resource_type,
          details: a.details ? JSON.parse(a.details) : null,
          ipAddress: a.ip_address,
          user: {
            email: a.user_email,
            name: a.user_name,
          },
          createdAt: a.created_at,
        })),
      },
    });
  })
);

export { router as familyRouter };
