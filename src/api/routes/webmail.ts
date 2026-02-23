/**
 * Webmail API Routes
 * 
 * Provides email access for the built-in webmail client
 * Similar to IMAP but via REST API
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDatabase } from '../../database';
import { authenticateJwt } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { apiLogger } from '../../utils/logger';

const router = Router();

// Validation schemas
const sendEmailSchema = z.object({
  to: z.array(z.string().email()),
  cc: z.array(z.string().email()).optional().default([]),
  bcc: z.array(z.string().email()).optional().default([]),
  subject: z.string().min(1),
  text: z.string().optional(),
  html: z.string().optional(),
  replyTo: z.string().email().optional(),
});

const updateEmailSchema = z.object({
  isRead: z.boolean().optional(),
  isStarred: z.boolean().optional(),
  folder: z.string().optional(),
});

/**
 * GET /api/v1/webmail/folders
 * List all folders for the authenticated user
 */
router.get('/folders',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const db = getDatabase();
    
    // Get system folders with counts
    const systemFolders = [
      { name: 'inbox', displayName: 'Inbox', system: true },
      { name: 'sent', displayName: 'Sent', system: true },
      { name: 'drafts', displayName: 'Drafts', system: true },
      { name: 'spam', displayName: 'Spam', system: true },
      { name: 'trash', displayName: 'Trash', system: true },
    ];
    
    // Get counts for each folder
    const foldersWithCounts = await Promise.all(
      systemFolders.map(async (folder) => {
        const count = db.prepare(`
          SELECT COUNT(*) as count FROM emails 
          WHERE user_id = ? AND folder = ? AND direction = ?
        `).get(userId, folder.name, folder.name === 'sent' ? 'outbound' : 'inbound') as { count: number };
        
        const unread = folder.name === 'inbox' ? 
          (db.prepare(`
            SELECT COUNT(*) as count FROM emails 
            WHERE user_id = ? AND folder = ? AND is_read = 0
          `).get(userId, folder.name) as { count: number }).count : 0;
        
        return {
          ...folder,
          count: count.count,
          unread: unread,
        };
      })
    );
    
    // Get custom folders
    const customFolders = db.prepare(`
      SELECT id, name, parent_id, created_at
      FROM folders
      WHERE user_id = ?
      ORDER BY name ASC
    `).all(userId) as Array<{
      id: number;
      name: string;
      parent_id: number | null;
      created_at: string;
    }>;
    
    res.json({
      success: true,
      data: {
        folders: [...foldersWithCounts, ...customFolders.map(f => ({
          name: f.name,
          displayName: f.name,
          system: false,
          count: 0,
          unread: 0,
          id: f.id,
          parentId: f.parent_id,
          createdAt: f.created_at,
        }))],
      },
    });
  })
);

/**
 * GET /api/v1/webmail/emails
 * List emails in a folder with pagination
 */
router.get('/emails',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const folder = (req.query.folder as string) || 'inbox';
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 50);
    const offset = (page - 1) * limit;
    
    const db = getDatabase();
    
    // Get total count
    const countResult = db.prepare(`
      SELECT COUNT(*) as total FROM emails 
      WHERE user_id = ? AND folder = ?
    `).get(userId, folder) as { total: number };
    
    // Get emails with sender info
    const emails = db.prepare(`
      SELECT 
        e.id,
        e.message_id,
        e.subject,
        e.sender,
        e.recipient,
        e.preview,
        e.is_read,
        e.is_starred,
        e.has_attachments,
        e.size_bytes,
        e.created_at,
        e.folder,
        u.full_name as sender_name
      FROM emails e
      LEFT JOIN users u ON e.sender = u.email
      WHERE e.user_id = ? AND e.folder = ?
      ORDER BY e.created_at DESC
      LIMIT ? OFFSET ?
    `).all(userId, folder, limit, offset) as Array<{
      id: number;
      message_id: string;
      subject: string;
      sender: string;
      recipient: string;
      preview: string | null;
      is_read: number;
      is_starred: number;
      has_attachments: number;
      size_bytes: number;
      created_at: string;
      folder: string;
      sender_name: string | null;
    }>;
    
    res.json({
      success: true,
      data: {
        emails: emails.map(e => ({
          id: e.id,
          messageId: e.message_id,
          subject: e.subject,
          sender: e.sender_name || e.sender,
          recipient: e.recipient,
          preview: e.preview || '',
          isRead: !!e.is_read,
          isStarred: !!e.is_starred,
          hasAttachments: !!e.has_attachments,
          sizeBytes: e.size_bytes,
          date: e.created_at,
          folder: e.folder,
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
 * GET /api/v1/webmail/emails/:id
 * Get full email details including body and attachments
 */
router.get('/emails/:id',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const emailId = parseInt(req.params.id);
    
    if (isNaN(emailId)) {
      throw new ApiError('Invalid email ID', 400);
    }
    
    const db = getDatabase();
    
    // Get email details
    const email = db.prepare(`
      SELECT 
        e.*,
        u.full_name as sender_name
      FROM emails e
      LEFT JOIN users u ON e.sender = u.email
      WHERE e.id = ? AND e.user_id = ?
    `).get(emailId, userId) as {
      id: number;
      message_id: string;
      subject: string;
      sender: string;
      recipient: string;
      cc: string | null;
      bcc: string | null;
      text_content: string | null;
      html_content: string | null;
      is_read: number;
      is_starred: number;
      has_attachments: number;
      size_bytes: number;
      created_at: string;
      folder: string;
      sender_name: string | null;
    } | undefined;
    
    if (!email) {
      throw new ApiError('Email not found', 404);
    }
    
    // Get attachments
    let attachments: any[] = [];
    if (email.has_attachments) {
      attachments = db.prepare(`
        SELECT id, filename, content_type, size_bytes, created_at
        FROM attachments
        WHERE email_id = ?
      `).all(emailId) as Array<{
        id: number;
        filename: string;
        content_type: string;
        size_bytes: number;
        created_at: string;
      }>;
    }
    
    res.json({
      success: true,
      data: {
        email: {
          id: email.id,
          messageId: email.message_id,
          subject: email.subject,
          sender: email.sender_name || email.sender,
          recipient: email.recipient,
          cc: email.cc,
          bcc: email.bcc,
          textContent: email.text_content,
          htmlContent: email.html_content,
          isRead: !!email.is_read,
          isStarred: !!email.is_starred,
          hasAttachments: !!email.has_attachments,
          sizeBytes: email.size_bytes,
          date: email.created_at,
          folder: email.folder,
          attachments: attachments.map(a => ({
            id: a.id,
            filename: a.filename,
            contentType: a.content_type,
            size: a.size_bytes,
            createdAt: a.created_at,
          })),
        },
      },
    });
  })
);

/**
 * POST /api/v1/webmail/emails
 * Send a new email via webmail
 */
router.post('/emails',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const userEmail = req.user!.email;
    
    // Validate request
    const validated = sendEmailSchema.parse(req.body);
    
    // Ensure at least one recipient
    if (validated.to.length === 0 && 
        (!validated.cc || validated.cc.length === 0) && 
        (!validated.bcc || validated.bcc.length === 0)) {
      throw new ApiError('At least one recipient is required', 400);
    }
    
    const db = getDatabase();
    
    // Generate message ID
    const domain = req.user!.email.split('@')[1] || 'localhost';
    const messageId = `<${Date.now()}.${Math.random().toString(36).substr(2, 9)}@${domain}>`;
    
    // Calculate size
    const bodySize = (validated.text?.length || 0) + (validated.html?.length || 0);
    const totalSize = bodySize + JSON.stringify(validated).length;
    
    // Create email record
    const result = db.prepare(`
      INSERT INTO emails (
        user_id, message_id, direction, subject, sender, recipient,
        cc, bcc, text_content, html_content, size_bytes, status,
        folder, is_read, created_at
      ) VALUES (?, ?, 'outbound', ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'sent', 1, datetime('now'))
    `).run(
      userId,
      messageId,
      validated.subject,
      userEmail,
      validated.to.join(', '),
      validated.cc?.join(', ') || null,
      validated.bcc?.join(', ') || null,
      validated.text || null,
      validated.html || null,
      totalSize
    );
    
    const emailId = result.lastInsertRowid;
    
    // Queue for sending
    // TODO: Integrate with outbound queue
    
    apiLogger.info('Email sent via webmail', {
      userId,
      emailId,
      to: validated.to.length,
      subject: validated.subject,
    });
    
    res.status(201).json({
      success: true,
      message: 'Email queued for delivery',
      data: {
        id: emailId,
        messageId,
        status: 'queued',
      },
    });
  })
);

/**
 * PUT /api/v1/webmail/emails/:id
 * Update email (mark read/unread, star, move folder)
 */
router.put('/emails/:id',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const emailId = parseInt(req.params.id);
    
    if (isNaN(emailId)) {
      throw new ApiError('Invalid email ID', 400);
    }
    
    const validated = updateEmailSchema.parse(req.body);
    const db = getDatabase();
    
    // Build update query dynamically
    const updates: string[] = [];
    const params: any[] = [];
    
    if (validated.isRead !== undefined) {
      updates.push('is_read = ?');
      params.push(validated.isRead ? 1 : 0);
    }
    
    if (validated.isStarred !== undefined) {
      updates.push('is_starred = ?');
      params.push(validated.isStarred ? 1 : 0);
    }
    
    if (validated.folder !== undefined) {
      updates.push('folder = ?');
      params.push(validated.folder);
    }
    
    if (updates.length === 0) {
      throw new ApiError('No fields to update', 400);
    }
    
    params.push(emailId, userId);
    
    const result = db.prepare(`
      UPDATE emails SET ${updates.join(', ')} WHERE id = ? AND user_id = ?
    `).run(...params);
    
    if (result.changes === 0) {
      throw new ApiError('Email not found or no changes made', 404);
    }
    
    res.json({
      success: true,
      message: 'Email updated',
    });
  })
);

/**
 * DELETE /api/v1/webmail/emails/:id
 * Delete an email (move to trash or permanent delete)
 */
router.delete('/emails/:id',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const emailId = parseInt(req.params.id);
    const permanent = req.query.permanent === 'true';
    
    if (isNaN(emailId)) {
      throw new ApiError('Invalid email ID', 400);
    }
    
    const db = getDatabase();
    
    if (permanent) {
      // Permanent delete
      const result = db.prepare(`
        DELETE FROM emails WHERE id = ? AND user_id = ?
      `).run(emailId, userId);
      
      if (result.changes === 0) {
        throw new ApiError('Email not found', 404);
      }
    } else {
      // Move to trash
      const result = db.prepare(`
        UPDATE emails SET folder = 'trash' WHERE id = ? AND user_id = ?
      `).run(emailId, userId);
      
      if (result.changes === 0) {
        throw new ApiError('Email not found', 404);
      }
    }
    
    res.json({
      success: true,
      message: permanent ? 'Email permanently deleted' : 'Email moved to trash',
    });
  })
);

/**
 * POST /api/v1/webmail/folders
 * Create a new custom folder
 */
router.post('/folders',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const { name, parentId } = req.body;
    
    if (!name || typeof name !== 'string' || name.length < 1) {
      throw new ApiError('Folder name is required', 400);
    }
    
    // Validate folder name
    const validName = name.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
    if (!validName) {
      throw new ApiError('Invalid folder name', 400);
    }
    
    const db = getDatabase();
    
    // Check for duplicate
    const existing = db.prepare(`
      SELECT id FROM folders WHERE user_id = ? AND name = ?
    `).get(userId, validName);
    
    if (existing) {
      throw new ApiError('Folder already exists', 409);
    }
    
    const result = db.prepare(`
      INSERT INTO folders (user_id, name, parent_id, created_at)
      VALUES (?, ?, ?, datetime('now'))
    `).run(userId, validName, parentId || null);
    
    res.status(201).json({
      success: true,
      data: {
        id: result.lastInsertRowid,
        name: validName,
        parentId: parentId || null,
      },
    });
  })
);

/**
 * GET /api/v1/webmail/search
 * Search emails
 */
router.get('/search',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const query = req.query.q as string;
    
    if (!query || query.length < 2) {
      throw new ApiError('Search query must be at least 2 characters', 400);
    }
    
    const db = getDatabase();
    
    // Search in subject, sender, recipient, and content
    const emails = db.prepare(`
      SELECT 
        e.id,
        e.message_id,
        e.subject,
        e.sender,
        e.recipient,
        e.preview,
        e.is_read,
        e.is_starred,
        e.has_attachments,
        e.folder,
        e.created_at
      FROM emails e
      WHERE e.user_id = ? AND (
        e.subject LIKE ? OR
        e.sender LIKE ? OR
        e.recipient LIKE ? OR
        e.text_content LIKE ?
      )
      ORDER BY e.created_at DESC
      LIMIT 50
    `).all(
      userId,
      `%${query}%`,
      `%${query}%`,
      `%${query}%`,
      `%${query}%`
    ) as Array<{
      id: number;
      message_id: string;
      subject: string;
      sender: string;
      recipient: string;
      preview: string | null;
      is_read: number;
      is_starred: number;
      has_attachments: number;
      folder: string;
      created_at: string;
    }>;
    
    res.json({
      success: true,
      data: {
        emails: emails.map(e => ({
          id: e.id,
          messageId: e.message_id,
          subject: e.subject,
          sender: e.sender,
          recipient: e.recipient,
          preview: e.preview || '',
          isRead: !!e.is_read,
          isStarred: !!e.is_starred,
          hasAttachments: !!e.has_attachments,
          folder: e.folder,
          date: e.created_at,
        })),
        query,
        count: emails.length,
      },
    });
  })
);

/**
 * GET /api/v1/webmail/emails/:id/thread
 * Get email conversation thread
 */
router.get('/emails/:id/thread',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const emailId = parseInt(req.params.id);
    
    if (isNaN(emailId)) {
      throw new ApiError('Invalid email ID', 400);
    }
    
    const db = getDatabase();
    
    // Get the current email to find thread reference
    const email = db.prepare(`
      SELECT subject, message_id, in_reply_to, references
      FROM emails WHERE id = ? AND user_id = ?
    `).get(emailId, userId) as {
      subject: string;
      message_id: string;
      in_reply_to: string | null;
      references: string | null;
    } | undefined;
    
    if (!email) {
      throw new ApiError('Email not found', 404);
    }
    
    // Extract base subject (remove Re:, Fwd:, etc.)
    const baseSubject = email.subject.replace(/^(Re:|Fwd:|RE:|FWD:)\s*/i, '');
    
    // Find all emails in the thread
    const thread = db.prepare(`
      SELECT 
        e.id,
        e.message_id,
        e.subject,
        e.sender,
        e.recipient,
        e.preview,
        e.is_read,
        e.is_starred,
        e.has_attachments,
        e.folder,
        e.created_at,
        e.in_reply_to
      FROM emails e
      WHERE e.user_id = ? AND (
        e.subject LIKE ? OR
        e.subject = ? OR
        e.references LIKE ? OR
        e.in_reply_to = ? OR
        e.message_id = ?
      )
      ORDER BY e.created_at ASC
    `).all(
      userId,
      `%${baseSubject}%`,
      email.subject,
      `%${email.message_id}%`,
      email.message_id,
      email.message_id
    ) as Array<{
      id: number;
      message_id: string;
      subject: string;
      sender: string;
      recipient: string;
      preview: string | null;
      is_read: number;
      is_starred: number;
      has_attachments: number;
      folder: string;
      created_at: string;
      in_reply_to: string | null;
    }>;
    
    res.json({
      success: true,
      data: {
        thread: thread.map(e => ({
          id: e.id,
          messageId: e.message_id,
          subject: e.subject,
          sender: e.sender,
          recipient: e.recipient,
          preview: e.preview || '',
          isRead: !!e.is_read,
          isStarred: !!e.is_starred,
          hasAttachments: !!e.has_attachments,
          folder: e.folder,
          date: e.created_at,
          inReplyTo: e.in_reply_to,
        })),
        count: thread.length,
      },
    });
  })
);

/**
 * GET /api/v1/webmail/contacts
 * Get user's contacts for autocomplete
 */
router.get('/contacts',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const db = getDatabase();
    
    // Get unique senders/recipients from emails
    const contacts = db.prepare(`
      SELECT DISTINCT 
        CASE 
          WHEN e.sender = u.email THEN e.recipient 
          ELSE e.sender 
        END as email,
        MAX(e.created_at) as last_contact
      FROM emails e
      JOIN users u ON e.user_id = u.id
      WHERE e.user_id = ? AND (
        e.sender != u.email OR e.recipient != u.email
      )
      GROUP BY email
      ORDER BY last_contact DESC
      LIMIT 100
    `).all(userId) as Array<{
      email: string;
      last_contact: string;
    }>;
    
    // Also get from address book if exists
    const addressBook = db.prepare(`
      SELECT email, name, created_at
      FROM contacts
      WHERE user_id = ?
      ORDER BY name ASC, email ASC
    `).all(userId) as Array<{
      email: string;
      name: string | null;
      created_at: string;
    }> | undefined[];
    
    const allContacts = new Map();
    
    // Add from address book
    if (addressBook) {
      addressBook.forEach(c => {
        if (c) {
          allContacts.set(c.email, {
            email: c.email,
            name: c.name || c.email.split('@')[0],
            source: 'address_book',
          });
        }
      });
    }
    
    // Add from email history
    contacts.forEach(c => {
      if (!allContacts.has(c.email)) {
        allContacts.set(c.email, {
          email: c.email,
          name: c.email.split('@')[0],
          source: 'email_history',
          lastContact: c.last_contact,
        });
      }
    });
    
    res.json({
      success: true,
      data: {
        contacts: Array.from(allContacts.values()),
      },
    });
  })
);

/**
 * POST /api/v1/webmail/attachments
 * Upload attachment for email
 */
router.post('/attachments',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    // In a real implementation, this would handle multipart/form-data
    // For now, return a mock response
    const attachmentId = Date.now();
    
    res.status(201).json({
      success: true,
      data: {
        id: attachmentId,
        filename: 'uploaded-file',
        size: 0,
        uploaded: true,
      },
    });
  })
);

/**
 * GET /api/v1/webmail/attachments/:id/download
 * Download an attachment
 */
router.get('/attachments/:id/download',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const attachmentId = parseInt(req.params.id);
    
    if (isNaN(attachmentId)) {
      throw new ApiError('Invalid attachment ID', 400);
    }
    
    const db = getDatabase();
    
    // Get attachment with email ownership check
    const attachment = db.prepare(`
      SELECT a.*, e.user_id
      FROM attachments a
      JOIN emails e ON a.email_id = e.id
      WHERE a.id = ? AND e.user_id = ?
    `).get(attachmentId, userId) as {
      id: number;
      filename: string;
      content_type: string;
      size_bytes: number;
      storage_path: string;
      user_id: number;
    } | undefined;
    
    if (!attachment) {
      throw new ApiError('Attachment not found', 404);
    }
    
    // In a real implementation, stream the file
    // For now, return metadata
    res.json({
      success: true,
      data: {
        id: attachment.id,
        filename: attachment.filename,
        contentType: attachment.content_type,
        size: attachment.size_bytes,
        downloadUrl: `/api/v1/webmail/attachments/${attachment.id}/file`,
      },
    });
  })
);

export { router as webmailRouter };
