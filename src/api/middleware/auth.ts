import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { getDatabase } from '../../database';
import { apiLogger } from '../../utils/logger';
import { config } from '../../config';
import { ApiError } from './errorHandler';

// Extend Express Request type
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: number;
        email: string;
        isAdmin: boolean;
      };
      apiKey?: {
        id: number;
        userId: number;
        permissions: string[];
      };
    }
  }
}

/**
 * JWT authentication middleware
 */
export const authenticateJwt = (req: Request, res: Response, next: NextFunction): void => {
  try {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new ApiError('Authorization header required', 401);
    }
    
    const token = authHeader.substring(7);
    
    // Verify JWT
    const decoded = jwt.verify(token, config.JWT_SECRET) as {
      userId: number;
      email: string;
      isAdmin: boolean;
    };
    
    // Add user to request
    req.user = {
      id: decoded.userId,
      email: decoded.email,
      isAdmin: decoded.isAdmin,
    };
    
    next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      next(new ApiError('Invalid or expired token', 401));
    } else {
      next(error);
    }
  }
};

/**
 * API key authentication middleware
 */
export const authenticateApiKey = (req: Request, res: Response, next: NextFunction): void => {
  try {
    const apiKey = req.headers['x-api-key'] as string;
    
    if (!apiKey) {
      // Try JWT if no API key
      return authenticateJwt(req, res, next);
    }
    
    const db = getDatabase();
    
    // Look up API key
    const keyRecord = db.prepare(`
      SELECT ak.id, ak.user_id, ak.permissions, ak.is_active, u.is_active as user_active
      FROM api_keys ak
      JOIN users u ON ak.user_id = u.id
      WHERE ak.key_hash = ? AND ak.is_active = 1 AND u.is_active = 1
    `).get(apiKey) as {
      id: number;
      user_id: number;
      permissions: string;
      is_active: number;
      user_active: number;
    } | undefined;
    
    if (!keyRecord) {
      throw new ApiError('Invalid API key', 401);
    }
    
    // Update last used timestamp
    db.prepare('UPDATE api_keys SET last_used_at = datetime("now") WHERE id = ?').run(keyRecord.id);
    
    // Add API key info to request
    req.apiKey = {
      id: keyRecord.id,
      userId: keyRecord.user_id,
      permissions: keyRecord.permissions ? keyRecord.permissions.split(',') : ['send_email'],
    };
    
    // Also set user for consistency
    const user = db.prepare('SELECT id, email, is_admin FROM users WHERE id = ?').get(keyRecord.user_id) as
      { id: number; email: string; is_admin: number } | undefined;
    
    if (user) {
      req.user = {
        id: user.id,
        email: user.email,
        isAdmin: !!user.is_admin,
      };
    }
    
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Optional authentication middleware
 */
export const optionalAuth = (req: Request, res: Response, next: NextFunction): void => {
  try {
    const authHeader = req.headers.authorization;
    const apiKey = req.headers['x-api-key'];
    
    if (!authHeader && !apiKey) {
      // No auth provided, continue as anonymous
      return next();
    }
    
    // Try to authenticate
    if (apiKey) {
      return authenticateApiKey(req, res, next);
    } else {
      return authenticateJwt(req, res, next);
    }
  } catch (error) {
    // Auth failed but optional, continue as anonymous
    next();
  }
};

/**
 * Admin-only middleware
 */
export const requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (!req.user || !req.user.isAdmin) {
    next(new ApiError('Admin access required', 403));
    return;
  }
  next();
};

/**
 * Check specific permission middleware
 */
export const requirePermission = (permission: string) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    // Check API key permissions
    if (req.apiKey) {
      if (!req.apiKey.permissions.includes(permission) && !req.apiKey.permissions.includes('*')) {
        next(new ApiError(`Permission '${permission}' required`, 403));
        return;
      }
    }
    
    // JWT authenticated users have all permissions for their own resources
    if (!req.user && !req.apiKey) {
      next(new ApiError('Authentication required', 401));
      return;
    }
    
    next();
  };
};

/**
 * Generate JWT token
 */
export const generateToken = (userId: number, email: string, isAdmin: boolean): string => {
  return jwt.sign(
    { userId, email, isAdmin },
    config.JWT_SECRET,
    { expiresIn: config.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] }
  );
};

/**
 * Generate refresh token
 */
export const generateRefreshToken = (userId: number): string => {
  return jwt.sign(
    { userId, type: 'refresh' },
    config.JWT_SECRET,
    { expiresIn: '7d' as jwt.SignOptions['expiresIn'] }
  );
};
