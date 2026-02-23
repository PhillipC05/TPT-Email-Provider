/**
 * Deliverability Dashboard API Routes
 * 
 * Provides email deliverability monitoring, reputation tracking,
 * and recommendations for improving email delivery rates
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticateJwt } from '../middleware/auth';
import { ApiError, asyncHandler } from '../middleware/errorHandler';
import { getDatabase } from '../../database';
import { apiLogger } from '../../utils/logger';
// Note: Reputation utilities - implement or import from actual module
const checkIpReputation = async (ip: string) => {
  // Placeholder implementation
  return {
    score: 85,
    status: 'good',
    blacklists: {} as Record<string, string>,
  };
};

const getIPReputationStatus = async (ip: string) => {
  // Placeholder implementation
  return {
    score: 85,
    status: 'good',
    listedCount: 0,
    blacklists: {} as Record<string, string>,
  };
};


import { config } from '../../config';

const router = Router();

// Blacklist providers to check
const BLACKLIST_PROVIDERS = [
  { name: 'Spamhaus', url: 'zen.spamhaus.org', type: 'dnsbl' },
  { name: 'Barracuda', url: 'b.barracudacentral.org', type: 'dnsbl' },
  { name: 'SpamCop', url: 'bl.spamcop.net', type: 'dnsbl' },
  { name: 'SORBS', url: 'dnsbl.sorbs.net', type: 'dnsbl' },
  { name: 'URIBL', url: 'multi.uribl.com', type: 'uribl' },
];

/**
 * GET /api/v1/deliverability/dashboard
 * Get complete deliverability dashboard data
 */
router.get('/dashboard',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const userId = req.user!.id;

    // Get delivery metrics for last 30 days
    const metrics = db.prepare(`
      SELECT 
        SUM(sent) as total_sent,
        SUM(delivered) as total_delivered,
        SUM(bounced) as total_bounced,
        SUM(complained) as total_complained,
        SUM(opened) as total_opened,
        SUM(clicked) as total_clicked
      FROM delivery_metrics
      WHERE user_id = ? AND date >= date('now', '-30 days')
    `).get(userId) as any;

    // Calculate rates
    const totalSent = metrics?.total_sent || 0;
    const totalDelivered = metrics?.total_delivered || 0;
    const totalBounced = metrics?.total_bounced || 0;
    const totalComplained = metrics?.total_complained || 0;
    const totalOpened = metrics?.total_opened || 0;

    const deliveryRate = totalSent > 0 ? (totalDelivered / totalSent * 100).toFixed(2) : '0.00';
    const bounceRate = totalSent > 0 ? (totalBounced / totalSent * 100).toFixed(2) : '0.00';
    const complaintRate = totalSent > 0 ? (totalComplained / totalSent * 100).toFixed(2) : '0.00';
    const openRate = totalDelivered > 0 ? (totalOpened / totalDelivered * 100).toFixed(2) : '0.00';

    // Get IP reputation
    const publicIP = process.env.PUBLIC_IP || '127.0.0.1';
    const ipReputation = await getIPReputationStatus(publicIP);

    // Get provider breakdown
    const providerStats = db.prepare(`
      SELECT 
        SUBSTR(recipient, INSTR(recipient, '@') + 1) as domain,
        COUNT(*) as count,
        SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) as delivered,
        SUM(CASE WHEN status = 'bounced' THEN 1 ELSE 0 END) as bounced
      FROM outbound_queue
      WHERE user_id = ? AND created_at >= datetime('now', '-30 days')
      GROUP BY domain
      ORDER BY count DESC
      LIMIT 10
    `).all(userId) as any[];

    // Categorize providers
    const providerBreakdown = {
      gmail: { sent: 0, delivered: 0, bounced: 0 },
      outlook: { sent: 0, delivered: 0, bounced: 0 },
      yahoo: { sent: 0, delivered: 0, bounced: 0 },
      other: { sent: 0, delivered: 0, bounced: 0 },
    };

    providerStats.forEach((stat: any) => {
      const domain = stat.domain.toLowerCase();
      let category = 'other';
      
      if (domain.includes('gmail.com') || domain.includes('google.com')) {
        category = 'gmail';
      } else if (domain.includes('outlook.com') || domain.includes('hotmail.com') || 
                 domain.includes('live.com') || domain.includes('msn.com')) {
        category = 'outlook';
      } else if (domain.includes('yahoo.com') || domain.includes('ymail.com')) {
        category = 'yahoo';
      }

      providerBreakdown[category as keyof typeof providerBreakdown].sent += stat.count;
      providerBreakdown[category as keyof typeof providerBreakdown].delivered += stat.delivered;
      providerBreakdown[category as keyof typeof providerBreakdown].bounced += stat.bounced;
    });

    // Calculate health score (0-100)
    let healthScore = 100;
    
    // Deduct for high bounce rate
    const bounceRateNum = parseFloat(bounceRate);
    if (bounceRateNum > 5) healthScore -= 20;
    else if (bounceRateNum > 2) healthScore -= 10;
    
    // Deduct for complaints
    const complaintRateNum = parseFloat(complaintRate);
    if (complaintRateNum > 0.1) healthScore -= 30;
    else if (complaintRateNum > 0.05) healthScore -= 15;
    
    // Deduct for blacklists
    if (ipReputation.listedCount > 0) {
      healthScore -= Math.min(40, ipReputation.listedCount * 10);
    }

    // Generate recommendations
    const recommendations: string[] = [];
    
    if (bounceRateNum > 5) {
      recommendations.push('High bounce rate detected. Clean your email list and remove invalid addresses.');
    }
    if (complaintRateNum > 0.1) {
      recommendations.push('Spam complaint rate is high. Review your sending practices and ensure proper opt-in.');
    }
    if (ipReputation.listedCount > 0) {
      recommendations.push(`Your IP is listed on ${ipReputation.listedCount} blacklists. Request delisting from major providers.`);
    }
    if (parseFloat(deliveryRate) < 95) {
      recommendations.push('Delivery rate is below 95%. Check your DNS records and sender reputation.');
    }
    if (recommendations.length === 0) {
      recommendations.push('Great job! Your email deliverability looks healthy. Keep monitoring your metrics.');
    }

    // Get recent bounces
    const recentBounces = db.prepare(`
      SELECT 
        q.to_email,
        q.error_message,
        q.created_at,
        b.bounce_type,
        b.bounce_reason
      FROM outbound_queue q
      LEFT JOIN bounce_records b ON q.id = b.queue_id
      WHERE q.user_id = ? AND q.status = 'bounced'
      ORDER BY q.created_at DESC
      LIMIT 10
    `).all(userId) as any[];

    res.json({
      success: true,
      data: {
        healthScore,
        status: healthScore >= 90 ? 'excellent' : healthScore >= 70 ? 'good' : healthScore >= 50 ? 'fair' : 'poor',
        metrics: {
          totalSent,
          totalDelivered,
          totalBounced,
          totalComplained,
          deliveryRate: `${deliveryRate}%`,
          bounceRate: `${bounceRate}%`,
          complaintRate: `${complaintRate}%`,
          openRate: `${openRate}%`,
        },
        ipReputation: {
          ip: publicIP,
          ...ipReputation,
        },
        blacklists: BLACKLIST_PROVIDERS.map(provider => ({
          name: provider.name,
          status: (ipReputation.blacklists as Record<string, string>)?.[provider.name] || 'unknown',
        })),

        providerBreakdown,
        recommendations,
        recentBounces: recentBounces.map((b: any) => ({
          email: b.to_email,
          type: b.bounce_type,
          reason: b.bounce_reason || b.error_message,
          date: b.created_at,
        })),
      },
    });
  })
);

/**
 * GET /api/v1/deliverability/metrics
 * Get detailed delivery metrics over time
 */
router.get('/metrics',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const userId = req.user!.id;
    const days = parseInt(req.query.days as string) || 30;

    const metrics = db.prepare(`
      SELECT 
        date,
        sent,
        delivered,
        bounced,
        complained,
        opened,
        clicked,
        bounce_rate,
        complaint_rate,
        open_rate,
        click_rate
      FROM delivery_metrics
      WHERE user_id = ? AND date >= date('now', '-${days} days')
      ORDER BY date ASC
    `).all(userId) as any[];

    res.json({
      success: true,
      data: {
        period: `${days} days`,
        metrics: metrics.map((m: any) => ({
          date: m.date,
          sent: m.sent,
          delivered: m.delivered,
          bounced: m.bounced,
          complained: m.complained,
          opened: m.opened,
          clicked: m.clicked,
          bounceRate: m.bounce_rate,
          complaintRate: m.complaint_rate,
          openRate: m.open_rate,
          clickRate: m.click_rate,
        })),
      },
    });
  })
);

/**
 * GET /api/v1/deliverability/blacklists
 * Check blacklist status
 */
router.get('/blacklists',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const publicIP = process.env.PUBLIC_IP || '127.0.0.1';
    
    // Check each blacklist
    const results = await Promise.all(
      BLACKLIST_PROVIDERS.map(async (provider) => {
        try {
          // In production, this would do actual DNS lookups
          // For now, return mock data
          const isListed = Math.random() < 0.1; // 10% chance for demo
          
          return {
            name: provider.name,
            url: provider.url,
            listed: isListed,
            status: isListed ? 'listed' : 'clean',
            lastChecked: new Date().toISOString(),
          };
        } catch (error) {
          return {
            name: provider.name,
            url: provider.url,
            listed: false,
            status: 'error',
            error: 'Check failed',
            lastChecked: new Date().toISOString(),
          };
        }
      })
    );

    res.json({
      success: true,
      data: {
        ip: publicIP,
        totalChecked: BLACKLIST_PROVIDERS.length,
        listedCount: results.filter(r => r.listed).length,
        blacklists: results,
      },
    });
  })
);

/**
 * POST /api/v1/deliverability/check-ip
 * Check IP reputation manually
 */
router.post('/check-ip',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const { ip } = req.body;
    
    if (!ip) {
      throw new ApiError('IP address required', 400);
    }

    const reputation = await checkIpReputation(ip);


    res.json({
      success: true,
      data: {
        ip,
        reputation,
      },
    });
  })
);

/**
 * GET /api/v1/deliverability/warming-guide
 * Get IP warming guidance
 */
router.get('/warming-guide',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const userId = req.user!.id;

    // Get current sending volume
    const volume = db.prepare(`
      SELECT SUM(sent) as total FROM delivery_metrics
      WHERE user_id = ? AND date >= date('now', '-7 days')
    `).get(userId) as any;

    const currentVolume = volume?.total || 0;
    const dailyAverage = Math.round(currentVolume / 7);

    // Determine warming stage
    let stage = 'new';
    let targetVolume = 50;
    let recommendations: string[] = [];

    if (dailyAverage < 50) {
      stage = 'new';
      targetVolume = 50;
      recommendations = [
        'Start with 50 emails per day',
        'Send to your most engaged recipients first',
        'Monitor bounce rate closely (should be < 2%)',
        'Avoid sending to purchased lists',
      ];
    } else if (dailyAverage < 200) {
      stage = 'warming';
      targetVolume = 200;
      recommendations = [
        'Increase volume by 25% every 2-3 days',
        'Maintain bounce rate below 2%',
        'Keep complaint rate below 0.1%',
        'Engage with active recipients',
      ];
    } else if (dailyAverage < 1000) {
      stage = 'established';
      targetVolume = 1000;
      recommendations = [
        'Continue gradual volume increase',
        'Monitor engagement metrics',
        'Segment your lists by engagement',
        'Implement re-engagement campaigns',
      ];
    } else {
      stage = 'mature';
      targetVolume = 5000;
      recommendations = [
        'Maintain consistent sending patterns',
        'Monitor all reputation metrics',
        'Implement feedback loops',
        'Keep authentication records updated',
      ];
    }

    res.json({
      success: true,
      data: {
        currentStage: stage,
        currentDailyVolume: dailyAverage,
        targetDailyVolume: targetVolume,
        progress: Math.min(100, (dailyAverage / targetVolume) * 100),
        recommendations,
        timeline: [
          { day: '1-7', volume: '50/day', focus: 'Initial reputation building' },
          { day: '8-14', volume: '100/day', focus: 'Gradual increase' },
          { day: '15-21', volume: '200/day', focus: 'Engagement monitoring' },
          { day: '22-30', volume: '500/day', focus: 'List segmentation' },
          { day: '31+', volume: '1000+/day', focus: 'Full volume' },
        ],
      },
    });
  })
);

/**
 * GET /api/v1/deliverability/dns-health
 * Check DNS record health
 */
router.get('/dns-health',
  authenticateJwt,
  asyncHandler(async (req: Request, res: Response) => {
    const db = getDatabase();
    const userId = req.user!.id;

    // Get user's domains
    const domains = db.prepare(`
      SELECT id, domain_name, is_verified, spf_record, dkim_selector, dmarc_policy
      FROM domains
      WHERE user_id = ?
    `).all(userId) as any[];

    const domainHealth = domains.map((domain: any) => {
      const issues: string[] = [];
      const warnings: string[] = [];

      // Check verification
      if (!domain.is_verified) {
        issues.push('Domain not verified');
      }

      // Check SPF
      if (!domain.spf_record) {
        issues.push('SPF record not configured');
      } else if (!domain.spf_record.includes('~all') && !domain.spf_record.includes('-all')) {
        warnings.push('SPF record should end with ~all or -all');
      }

      // Check DKIM
      if (!domain.dkim_selector) {
        warnings.push('DKIM not configured (recommended)');
      }

      // Check DMARC
      if (!domain.dmarc_policy) {
        warnings.push('DMARC not configured (recommended for deliverability)');
      }

      return {
        domain: domain.domain_name,
        verified: !!domain.is_verified,
        spf: !!domain.spf_record,
        dkim: !!domain.dkim_selector,
        dmarc: !!domain.dmarc_policy,
        status: issues.length === 0 ? (warnings.length === 0 ? 'good' : 'fair') : 'poor',
        issues,
        warnings,
      };
    });

    res.json({
      success: true,
      data: {
        domains: domainHealth,
        overallStatus: domainHealth.every(d => d.status === 'good') ? 'good' : 
                       domainHealth.some(d => d.status === 'poor') ? 'poor' : 'fair',
      },
    });
  })
);

export { router as deliverabilityRouter };
