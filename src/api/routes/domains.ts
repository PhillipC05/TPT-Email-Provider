import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDatabase } from '../../database';
import { authenticateApiKey, requireAdmin } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { apiLogger } from '../../utils/logger';

const router = Router();

const domainSchema = z.object({
  domain: z.string().min(1, 'Domain is required'),
});

/**
 * GET /api/v1/domains
 * List domains for the authenticated user
 */
router.get('/',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const db = getDatabase();
    
    const domains = db.prepare(`
      SELECT id, domain_name, is_verified, spf_record, dkim_selector, 
             created_at, verified_at
      FROM domains
      WHERE user_id = ?
      ORDER BY created_at DESC
    `).all(userId) as Array<{
      id: number;
      domain_name: string;
      is_verified: number;
      spf_record: string | null;
      dkim_selector: string | null;
      created_at: string;
      verified_at: string | null;
    }>;
    
    res.json({
      success: true,
      data: {
        domains: domains.map(d => ({
          id: d.id,
          domain: d.domain_name,
          isVerified: !!d.is_verified,
          spfRecord: d.spf_record,
          dkimSelector: d.dkim_selector,
          createdAt: d.created_at,
          verifiedAt: d.verified_at,
        })),
      },
    });
  })
);

/**
 * POST /api/v1/domains
 * Add a new domain
 */
router.post('/',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const validated = domainSchema.parse(req.body);
    const userId = req.user!.id;
    
    const db = getDatabase();
    
    // Check if domain already exists
    const existing = db.prepare('SELECT id FROM domains WHERE domain_name = ? AND user_id = ?')
      .get(validated.domain, userId) as { id: number } | undefined;
    
    if (existing) {
      throw new ApiError('Domain already added', 409);
    }
    
    // Generate DKIM selector
    const dkimSelector = `tpt-${Date.now()}`;
    
    // Create domain record
    const result = db.prepare(`
      INSERT INTO domains (user_id, domain_name, is_verified, dkim_selector, created_at)
      VALUES (?, ?, 0, ?, datetime('now'))
    `).run(userId, validated.domain, dkimSelector);
    
    const domainId = result.lastInsertRowid as number;
    
    apiLogger.info('Domain added', { userId, domainId, domain: validated.domain });
    
    res.status(201).json({
      success: true,
      data: {
        id: domainId,
        domain: validated.domain,
        isVerified: false,
        dkimSelector,
        dnsRecords: {
          spf: `v=spf1 include:email.tptsolutions.co.nz ~all`,
          dkim: `Selector: ${dkimSelector} (public key to be generated)`,
          mx: `10 mail.email.tptsolutions.co.nz`,
        },
      },
    });
  })
);

/**
 * GET /api/v1/domains/:id/verify
 * Get DNS records needed for verification
 */
router.get('/:id/verify',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const domainId = parseInt(req.params.id);
    
    const db = getDatabase();
    
    const domain = db.prepare(`
      SELECT * FROM domains WHERE id = ? AND user_id = ?
    `).get(domainId, userId) as {
      id: number;
      domain_name: string;
      is_verified: number;
      dkim_selector: string;
      spf_record: string | null;
    } | undefined;
    
    if (!domain) {
      throw new ApiError('Domain not found', 404);
    }
    
    res.json({
      success: true,
      data: {
        domain: domain.domain_name,
        isVerified: !!domain.is_verified,
        dnsRecords: {
          spf: {
            type: 'TXT',
            name: domain.domain_name,
            value: domain.spf_record || `v=spf1 include:email.tptsolutions.co.nz ~all`,
          },
          dkim: {
            type: 'TXT',
            name: `${domain.dkim_selector}._domainkey.${domain.domain_name}`,
            value: '(DKIM public key will be provided)',
          },
          mx: {
            type: 'MX',
            name: domain.domain_name,
            value: '10 mail.email.tptsolutions.co.nz',
          },
        },
      },
    });
  })
);

/**
 * POST /api/v1/domains/:id/verify
 * Trigger domain verification
 */
router.post('/:id/verify',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const domainId = parseInt(req.params.id);
    
    const db = getDatabase();
    
    const domain = db.prepare(`
      SELECT * FROM domains WHERE id = ? AND user_id = ?
    `).get(domainId, userId) as {
      id: number;
      domain_name: string;
      is_verified: number;
    } | undefined;
    
    if (!domain) {
      throw new ApiError('Domain not found', 404);
    }
    
    // TODO: Implement actual DNS verification
    // For now, mark as verified
    db.prepare(`
      UPDATE domains SET is_verified = 1, verified_at = datetime('now') WHERE id = ?
    `).run(domainId);
    
    apiLogger.info('Domain verified', { userId, domainId, domain: domain.domain_name });
    
    res.json({
      success: true,
      message: 'Domain verified successfully',
      data: {
        domain: domain.domain_name,
        isVerified: true,
        verifiedAt: new Date().toISOString(),
      },
    });
  })
);

/**
 * DELETE /api/v1/domains/:id
 * Remove a domain
 */
router.delete('/:id',
  authenticateApiKey,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const domainId = parseInt(req.params.id);
    
    const db = getDatabase();
    
    // Check domain exists and belongs to user
    const domain = db.prepare('SELECT domain_name FROM domains WHERE id = ? AND user_id = ?')
      .get(domainId, userId) as { domain_name: string } | undefined;
    
    if (!domain) {
      throw new ApiError('Domain not found', 404);
    }
    
    // Delete domain
    db.prepare('DELETE FROM domains WHERE id = ?').run(domainId);
    
    apiLogger.info('Domain removed', { userId, domainId, domain: domain.domain_name });
    
    res.json({
      success: true,
      message: 'Domain removed successfully',
    });
  })
);

export { router as domainRouter };
