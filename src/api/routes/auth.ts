import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { getDatabase } from '../../database';
import { generateToken, generateRefreshToken, authenticateJwt } from '../middleware/auth';
import { authRateLimiter } from '../middleware/rateLimiter';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { apiLogger } from '../../utils/logger';
import { config } from '../../config';

const router = Router();

// Validation schemas
const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
});

const registerSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  full_name: z.string().min(1, 'Name is required'),
});


const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required'),
});

/**
 * POST /api/v1/auth/login
 * Authenticate user and return JWT tokens
 */
router.post('/login', authRateLimiter, asyncHandler(async (req: Request, res: Response) => {
  // Validate request body
  const validated = loginSchema.parse(req.body);
  
  const db = getDatabase();
  
  // Find user by email
  const user = db.prepare('SELECT * FROM users WHERE email = ? AND is_active = 1').get(validated.email) as
    { id: number; email: string; password_hash: string; is_admin: number; full_name: string } | undefined;

  
  if (!user) {
    throw new ApiError('Invalid email or password', 401);
  }
  
  // Verify password
  const isValidPassword = await bcrypt.compare(validated.password, user.password_hash);
  if (!isValidPassword) {
    throw new ApiError('Invalid email or password', 401);
  }
  
  // Update last login
  db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(user.id);


  
  // Generate tokens
  const token = generateToken(user.id, user.email, !!user.is_admin);
  const refreshToken = generateRefreshToken(user.id);
  
  // Store refresh token (optional - for revocation capability)
  // db.prepare('INSERT INTO refresh_tokens (user_id, token, expires_at) VALUES (?, ?, ?)').run(...);
  
  apiLogger.info('User logged in', { userId: user.id, email: user.email });
  
  res.json({
    success: true,
    data: {
      user: {
        id: user.id,
        email: user.email,
        name: user.full_name,
        isAdmin: !!user.is_admin,
      },

      tokens: {
        accessToken: token,
        refreshToken: refreshToken,
        expiresIn: config.JWT_EXPIRES_IN,
      },
    },
  });
}));

/**
 * POST /api/v1/auth/register
 * Register a new user
 */
router.post('/register', asyncHandler(async (req: Request, res: Response) => {
  // Validate request body
  const validated = registerSchema.parse(req.body);
  
  const db = getDatabase();
  
  // Check if email already exists
  const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(validated.email) as
    { id: number } | undefined;
  
  if (existingUser) {
    throw new ApiError('Email already registered', 409);
  }
  
  // Hash password
  const passwordHash = await bcrypt.hash(validated.password, config.BCRYPT_ROUNDS);
  
  // Create user
  const result = db.prepare(`
    INSERT INTO users (email, password_hash, full_name, quota_bytes, is_active, created_at)
    VALUES (?, ?, ?, 1073741824, 1, datetime('now'))
  `).run(validated.email, passwordHash, validated.full_name);


  
  const userId = result.lastInsertRowid as number;
  
  // Create default folders
  const folders = ['Inbox', 'Sent', 'Drafts', 'Trash'];
  const folderStmt = db.prepare('INSERT INTO folders (user_id, name, uid_validity, uid_next) VALUES (?, ?, 1, 1)');
  for (const folder of folders) {
    folderStmt.run(userId, folder);
  }
  
  // Generate tokens
  const token = generateToken(userId, validated.email, false);
  const refreshToken = generateRefreshToken(userId);
  
  apiLogger.info('User registered', { userId, email: validated.email });
  
  res.status(201).json({
    success: true,
    data: {
      user: {
        id: userId,
        email: validated.email,
        name: validated.full_name,
        isAdmin: false,
      },

      tokens: {
        accessToken: token,
        refreshToken: refreshToken,
        expiresIn: config.JWT_EXPIRES_IN,
      },
    },
  });
}));

/**
 * POST /api/v1/auth/refresh
 * Refresh access token using refresh token
 */
router.post('/refresh', asyncHandler(async (req: Request, res: Response) => {
  // Validate request body
  const validated = refreshSchema.parse(req.body);
  
  // Verify refresh token
  const jwt = await import('jsonwebtoken');
  const decoded = jwt.verify(validated.refreshToken, config.JWT_SECRET) as { userId: number; type: string };
  
  if (decoded.type !== 'refresh') {
    throw new ApiError('Invalid refresh token', 401);
  }
  
  const db = getDatabase();
  
  // Get user
  const user = db.prepare('SELECT id, email, is_admin FROM users WHERE id = ? AND is_active = 1').get(decoded.userId) as
    { id: number; email: string; is_admin: number } | undefined;
  
  if (!user) {
    throw new ApiError('User not found', 401);
  }
  
  // Generate new tokens
  const token = generateToken(user.id, user.email, !!user.is_admin);
  const refreshToken = generateRefreshToken(user.id);
  
  apiLogger.info('Token refreshed', { userId: user.id });
  
  res.json({
    success: true,
    data: {
      tokens: {
        accessToken: token,
        refreshToken: refreshToken,
        expiresIn: config.JWT_EXPIRES_IN,
      },
    },
  });
}));

/**
 * POST /api/v1/auth/logout
 * Logout user (revoke token)
 */
router.post('/logout', authenticateJwt, asyncHandler(async (req: Request, res: Response) => {
  // In a more complex system, you would add the token to a blacklist
  // For now, we just acknowledge the logout
  
  apiLogger.info('User logged out', { userId: req.user?.id });
  
  res.json({
    success: true,
    message: 'Logged out successfully',
  });
}));

/**
 * GET /api/v1/auth/me
 * Get current user info
 */
router.get('/me', authenticateJwt, asyncHandler(async (req: Request, res: Response) => {
  const db = getDatabase();
  
  const user = db.prepare(`
    SELECT id, email, full_name, quota_bytes, used_bytes, is_admin, created_at
    FROM users WHERE id = ?
  `).get(req.user!.id) as {
    id: number;
    email: string;
    full_name: string;
    quota_bytes: number;
    used_bytes: number;
    is_admin: number;
    created_at: string;
  } | undefined;



  
  if (!user) {
    throw new ApiError('User not found', 404);
  }
  
  res.json({
    success: true,
    data: {
      user: {
        id: user.id,
        email: user.email,
        name: user.full_name,
        quotaBytes: user.quota_bytes,
        usedQuotaBytes: user.used_bytes,
        isAdmin: !!user.is_admin,
        createdAt: user.created_at,
      },



    },
  });
}));

/**
 * PUT /api/v1/auth/password
 * Change password
 */
router.put('/password', authenticateJwt, asyncHandler(async (req: Request, res: Response) => {
  const schema = z.object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
  });
  
  const validated = schema.parse(req.body);
  
  const db = getDatabase();
  
  // Get current password hash
  const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as
    { password_hash: string } | undefined;
  
  if (!user) {
    throw new ApiError('User not found', 404);
  }
  
  // Verify current password
  const isValid = await bcrypt.compare(validated.currentPassword, user.password_hash);
  if (!isValid) {
    throw new ApiError('Current password is incorrect', 401);
  }
  
  // Hash new password
  const newHash = await bcrypt.hash(validated.newPassword, config.BCRYPT_ROUNDS);
  
  // Update password
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.user!.id);
  
  apiLogger.info('Password changed', { userId: req.user!.id });
  
  res.json({
    success: true,
    message: 'Password changed successfully',
  });
}));

export { router as authRouter };
