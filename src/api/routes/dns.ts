/**
 * DNS and Deliverability API Routes
 */

import { Router } from 'express';
import { authenticateJwt } from '../middleware/auth';
import { validateEmailDomain, generateSpfRecord, generateDmarcRecord, isDomainEmailReady } from '../../utils/dns';
import { checkIpReputation, getWarmingRecommendations, calculateSenderScore, getReputationDescription } from '../../utils/reputation';
import { getDatabase } from '../../database';
import { logger } from '../../utils/logger';

const router = Router();

// Get DNS validation for a domain
router.get('/validate/:domain', authenticateJwt, async (req, res, next): Promise<void> => {
  try {
    const { domain } = req.params;
    const serverIp = req.app.locals.config?.serverIp;

    const validation = await validateEmailDomain(domain, serverIp);

    res.json({
      success: true,
      data: validation,
    });
  } catch (error) {
    next(error);
  }
});

// Generate DNS records for a domain
router.post('/generate/:domain', authenticateJwt, async (req, res, next): Promise<void> => {
  try {
    const { domain } = req.params;
    const { ipAddresses, includeDomains, dmarcPolicy } = req.body;

    const spf = generateSpfRecord(ipAddresses || [], includeDomains || []);
    const dmarc = generateDmarcRecord(domain, dmarcPolicy || 'none');

    // Get DKIM public key from domain record if exists
    const db = getDatabase();
    const domainRecord = db.prepare('SELECT dkim_public_key, dkim_selector FROM domains WHERE domain_name = ?').get(domain) as { dkim_public_key?: string; dkim_selector?: string } | undefined;

    res.json({
      success: true,
      data: {
        domain,
        records: {
          mx: {
            type: 'MX',
            name: domain,
            value: `10 mail.${domain}`,
            priority: 10,
          },
          spf: {
            type: 'TXT',
            name: domain,
            value: spf,
          },
          dkim: domainRecord?.dkim_public_key ? {
            type: 'TXT',
            name: `${domainRecord.dkim_selector || 'default'}._domainkey.${domain}`,
            value: `v=DKIM1; k=rsa; p=${domainRecord.dkim_public_key}`,
          } : null,
          dmarc: {
            type: 'TXT',
            name: `_dmarc.${domain}`,
            value: dmarc,
          },
          ptr: {
            type: 'PTR',
            note: 'Must be configured by your ISP',
            value: `mail.${domain}`,
          },
        },
        instructions: {
          mx: 'Add this MX record to your DNS to receive email',
          spf: 'Add this TXT record to authorize sending servers',
          dkim: domainRecord?.dkim_public_key ? 'Add this TXT record for email signing' : 'Generate DKIM keys first in domain settings',
          dmarc: 'Add this TXT record for email authentication policy',
          ptr: 'Contact your ISP to set reverse DNS (PTR) for your IP',
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// Check if domain is ready for email
router.get('/ready/:domain', authenticateJwt, async (req, res, next): Promise<void> => {
  try {
    const { domain } = req.params;
    const ready = await isDomainEmailReady(domain);

    res.json({
      success: true,
      data: {
        domain,
        ready,
        message: ready 
          ? 'Domain is properly configured for email' 
          : 'Domain is not ready - check DNS configuration',
      },
    });
  } catch (error) {
    next(error);
  }
});

// Check IP reputation
router.get('/reputation/:ip', authenticateJwt, async (req, res, next): Promise<void> => {
  try {
    const { ip } = req.params;

    // Validate IP format
    const ipRegex = /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;
    if (!ipRegex.test(ip)) {
      res.status(400).json({
        success: false,
        message: 'Invalid IP address format',
      });
      return;
    }

    const reputation = await checkIpReputation(ip);

    res.json({
      success: true,
      data: reputation,
    });
  } catch (error) {
    next(error);
  }
});

// Get IP warming recommendations
router.get('/warming', authenticateJwt, async (req, res, next): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const db = getDatabase();

    // Get user's first send date
    const firstSend = db.prepare(`
      SELECT MIN(created_at) as first_send 
      FROM outbound_queue 
      WHERE user_id = ? AND status = 'sent'
    `).get(userId) as { first_send?: string } | undefined;

    // Get current daily volume
    const today = new Date().toISOString().split('T')[0];
    const volume = db.prepare(`
      SELECT COUNT(*) as count 
      FROM outbound_queue 
      WHERE user_id = ? AND DATE(created_at) = ?
    `).get(userId, today) as { count?: number } | undefined;

    const daysSinceStart = firstSend?.first_send 
      ? Math.floor((Date.now() - new Date(firstSend.first_send).getTime()) / (1000 * 60 * 60 * 24))
      : 0;

    const recommendations = getWarmingRecommendations(daysSinceStart, volume?.count || 0);

    res.json({
      success: true,
      data: {
        daysSinceStart,
        currentVolume: volume?.count || 0,
        ...recommendations,
      },
    });
  } catch (error) {
    next(error);
  }
});

// Get sender score
router.get('/score', authenticateJwt, async (req, res, next): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const db = getDatabase();

    // Get metrics from last 30 days
    const metrics = db.prepare(`
      SELECT 
        COALESCE(SUM(sent), 0) as sent,
        COALESCE(SUM(delivered), 0) as delivered,
        COALESCE(SUM(bounced), 0) as bounced,
        COALESCE(SUM(complained), 0) as complained
      FROM delivery_metrics
      WHERE user_id = ? AND date >= date('now', '-30 days')
    `).get(userId) as { sent: number; delivered: number; bounced: number; complained: number };

    // Get blacklist count
    const serverIp = req.app.locals.config?.serverIp;
    let blacklistCount = 0;
    if (serverIp) {
      const reputation = await checkIpReputation(serverIp);
      blacklistCount = reputation.listedCount;
    }

    const score = calculateSenderScore({
      bounceRate: metrics.sent > 0 ? metrics.bounced / metrics.sent : 0,
      complaintRate: metrics.sent > 0 ? metrics.complained / metrics.sent : 0,
      spamTrapHits: 0,
      volume: metrics.sent,
      blacklistCount,
    });

    const description = getReputationDescription(score);

    res.json({
      success: true,
      data: {
        score,
        ...description,
        metrics: {
          sent: metrics.sent,
          bounced: metrics.bounced,
          complained: metrics.complained,
          bounceRate: metrics.sent > 0 ? ((metrics.bounced / metrics.sent) * 100).toFixed(2) + '%' : '0%',
          complaintRate: metrics.sent > 0 ? ((metrics.complained / metrics.sent) * 100).toFixed(3) + '%' : '0%',
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// Get reputation history
router.get('/history/:ip', authenticateJwt, async (req, res, next): Promise<void> => {
  try {
    const { ip } = req.params;
    const days = parseInt(req.query.days as string) || 30;

    const db = getDatabase();
    const history = db.prepare(`
      SELECT * FROM ip_reputation
      WHERE ip = ? AND checked_at >= date('now', '-${days} days')
      ORDER BY checked_at DESC
    `).all(ip);

    res.json({
      success: true,
      data: {
        ip,
        days,
        history,
      },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
