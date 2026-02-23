import { Request, Response, NextFunction } from 'express';
import { getDatabase } from '../../database';
import { apiLogger } from '../../utils/logger';

// Simple in-memory rate limiting
const requestCounts = new Map<string, { count: number; resetTime: number }>();

// Rate limit configuration
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 100; // 100 requests per minute for authenticated users
const RATE_LIMIT_MAX_ANONYMOUS = 20; // 20 requests per minute for anonymous

/**
 * Rate limiting middleware
 */
export const rateLimiter = (req: Request, res: Response, next: NextFunction): void => {
  const identifier = getIdentifier(req);
  const now = Date.now();
  
  // Get or create rate limit entry
  let entry = requestCounts.get(identifier);
  if (!entry || now > entry.resetTime) {
    entry = { count: 0, resetTime: now + RATE_LIMIT_WINDOW };
    requestCounts.set(identifier, entry);
  }
  
  // Check if limit exceeded
  const isAuthenticated = req.headers.authorization || req.headers['x-api-key'];
  const maxRequests = isAuthenticated ? RATE_LIMIT_MAX : RATE_LIMIT_MAX_ANONYMOUS;
  
  if (entry.count >= maxRequests) {
    apiLogger.warn('Rate limit exceeded', {
      identifier,
      path: req.path,
      method: req.method,
    });
    
    res.status(429).json({
      error: 'Too Many Requests',
      message: 'Rate limit exceeded. Please try again later.',
      retryAfter: Math.ceil((entry.resetTime - now) / 1000),
    });
    return;
  }
  
  // Increment count
  entry.count++;
  
  // Add rate limit headers
  res.setHeader('X-RateLimit-Limit', maxRequests.toString());
  res.setHeader('X-RateLimit-Remaining', (maxRequests - entry.count).toString());
  res.setHeader('X-RateLimit-Reset', new Date(entry.resetTime).toISOString());
  
  next();
};

/**
 * Get identifier for rate limiting
 */
function getIdentifier(req: Request): string {
  // Use API key if present
  const apiKey = req.headers['x-api-key'];
  if (apiKey && typeof apiKey === 'string') {
    return `apikey:${apiKey}`;
  }
  
  // Use user ID from JWT if authenticated
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    // Extract user ID from token (simplified)
    return `user:${authHeader}`;
  }
  
  // Fall back to IP address
  return `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
}

/**
 * Stricter rate limit for authentication endpoints
 */
export const authRateLimiter = (req: Request, res: Response, next: NextFunction): void => {
  const identifier = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const windowMs = 15 * 60 * 1000; // 15 minutes
  const maxAttempts = 5; // 5 attempts per 15 minutes
  
  let entry = requestCounts.get(`auth:${identifier}`);
  if (!entry || now > entry.resetTime) {
    entry = { count: 0, resetTime: now + windowMs };
    requestCounts.set(`auth:${identifier}`, entry);
  }
  
  if (entry.count >= maxAttempts) {
    res.status(429).json({
      error: 'Too Many Requests',
      message: 'Too many authentication attempts. Please try again later.',
    });
    return;
  }
  
  entry.count++;
  next();
};

/**
 * Email sending rate limiter (per user)
 */
export const emailRateLimiter = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = (req as any).user?.id;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    
    const db = getDatabase();
    
    // Get user's daily sent count
    const today = new Date().toISOString().split('T')[0];
    const result = db.prepare(`
      SELECT COUNT(*) as count FROM emails 
      WHERE user_id = ? AND DATE(created_at) = ? AND direction = 'outbound'
    `).get(userId, today) as { count: number };
    
    // Get user's daily limit
    const user = db.prepare('SELECT daily_send_limit FROM users WHERE id = ?').get(userId) as 
      { daily_send_limit: number } | undefined;
    
    const limit = user?.daily_send_limit || 200;
    
    if (result.count >= limit) {
      res.status(429).json({
        error: 'Daily Limit Exceeded',
        message: `You have reached your daily limit of ${limit} emails.`,
        limit,
        sent: result.count,
      });
      return;
    }
    
    // Add rate limit info to request
    (req as any).rateLimit = {
      limit,
      sent: result.count,
      remaining: limit - result.count,
    };
    
    next();
  } catch (error) {
    next(error);
  }
};
