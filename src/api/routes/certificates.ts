/**
 * Certificate Management API Routes
 * 
 * Provides endpoints for Let's Encrypt certificate management
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateJwt } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { certManager } from '../../utils/tls';
import { apiLogger } from '../../utils/logger';

const router = Router();

// Validation schemas
const requestCertSchema = z.object({
  domain: z.string().min(1),
  email: z.string().email(),
  useLetsEncrypt: z.boolean().default(true),
});

/**
 * GET /api/v1/certificates/status
 * Get current certificate status
 */
router.get('/status',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const status = certManager.getCertificateStatus();
    
    res.json({
      success: true,
      data: status,
    });
  })
);

/**
 * POST /api/v1/certificates/request
 * Request a new certificate
 */
router.post('/request',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const validated = requestCertSchema.parse(req.body);
    
    apiLogger.info('Certificate request initiated', {
      domain: validated.domain,
      email: validated.email,
      useLetsEncrypt: validated.useLetsEncrypt,
    });

    let result: { success: boolean; message: string };

    if (validated.useLetsEncrypt) {
      // Request Let's Encrypt certificate
      result = await certManager.requestLetsEncryptCertificate(
        validated.domain,
        validated.email
      );
    } else {
      // Generate self-signed certificate
      const success = certManager.generateSelfSignedCertificate(validated.domain);
      result = {
        success,
        message: success 
          ? `Self-signed certificate generated for ${validated.domain}`
          : 'Failed to generate self-signed certificate',
      };
    }

    if (!result.success) {
      throw new ApiError(result.message, 400);
    }

    res.json({
      success: true,
      message: result.message,
      data: {
        domain: validated.domain,
        type: validated.useLetsEncrypt ? 'letsencrypt' : 'selfsigned',
      },
    });
  })
);

/**
 * POST /api/v1/certificates/renew
 * Renew all certificates
 */
router.post('/renew',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    apiLogger.info('Certificate renewal initiated');
    
    const result = await certManager.renewCertificates();
    
    res.json({
      success: result.success,
      message: result.success 
        ? `Renewed ${result.renewed.length} certificate(s)`
        : `Renewal completed with ${result.failed.length} failure(s)`,
      data: {
        renewed: result.renewed,
        failed: result.failed,
      },
    });
  })
);

/**
 * POST /api/v1/certificates/setup-auto-renew
 * Setup automatic certificate renewal
 */
router.post('/setup-auto-renew',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    certManager.setupAutoRenewal();
    
    res.json({
      success: true,
      message: 'Auto-renewal setup instructions provided',
      data: {
        instructions: [
          'Open Windows Task Scheduler',
          'Create a new task that runs twice daily',
          'Action: Run certbot renew --quiet',
          'Or use: npm run cert:renew',
        ],
      },
    });
  })
);

/**
 * GET /api/v1/certificates/paths
 * Get certificate file paths
 */
router.get('/paths',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const paths = certManager.getCertificatePaths();
    
    if (!paths) {
      throw new ApiError('No certificates found', 404);
    }
    
    res.json({
      success: true,
      data: {
        certificate: paths.cert,
        privateKey: paths.key,
      },
    });
  })
);

export { router as certificateRouter };
