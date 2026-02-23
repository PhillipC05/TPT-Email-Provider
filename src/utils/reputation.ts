/**
 * Email Reputation Monitoring
 */

import { logger } from './logger';
import { getDatabase } from '../database';

// Major blacklist providers
const BLACKLISTS = {
  spamhaus: {
    name: 'Spamhaus',
    zones: ['zen.spamhaus.org', 'sbl.spamhaus.org', 'xbl.spamhaus.org', 'pbl.spamhaus.org'],
    url: 'https://www.spamhaus.org',
  },
  barracuda: {
    name: 'Barracuda',
    zones: ['b.barracudacentral.org'],
    url: 'https://www.barracudacentral.org',
  },
  spamcop: {
    name: 'SpamCop',
    zones: ['bl.spamcop.net'],
    url: 'https://www.spamcop.net',
  },
  uceprotect: {
    name: 'UCEPROTECT',
    zones: ['dnsbl-1.uceprotect.net', 'dnsbl-2.uceprotect.net', 'dnsbl-3.uceprotect.net'],
    url: 'https://www.uceprotect.net',
  },
  sorbs: {
    name: 'SORBS',
    zones: ['dnsbl.sorbs.net'],
    url: 'http://www.sorbs.net',
  },
  surbl: {
    name: 'SURBL',
    zones: ['multi.surbl.org'],
    url: 'http://www.surbl.org',
  },
};

export interface BlacklistCheck {
  provider: string;
  name: string;
  url: string;
  listed: boolean;
  zones: string[];
}

export interface ReputationStatus {
  ip: string;
  overall: 'good' | 'fair' | 'poor';
  blacklists: BlacklistCheck[];
  listedCount: number;
  totalChecked: number;
  lastChecked: Date;
}

/**
 * Check if IP is listed on a DNSBL (DNS Blacklist)
 */
async function checkDnsbl(ip: string, zone: string): Promise<boolean> {
  try {
    // Reverse IP for DNSBL lookup
    const reversedIp = ip.split('.').reverse().join('.');
    const lookupDomain = `${reversedIp}.${zone}`;
    
    // Use DNS lookup - if it resolves, the IP is listed
    const dns = await import('dns');
    const { promisify } = await import('util');
    const resolve4 = promisify(dns.resolve4);
    
    try {
      await resolve4(lookupDomain);
      return true; // Listed
    } catch (error) {
      return false; // Not listed
    }
  } catch (error) {
    logger.error(`DNSBL check error for ${ip} on ${zone}`, { error });
    return false;
  }
}

/**
 * Check IP against all major blacklists
 */
export async function checkIpReputation(ip: string): Promise<ReputationStatus> {
  const blacklists: BlacklistCheck[] = [];
  let listedCount = 0;

  for (const [key, provider] of Object.entries(BLACKLISTS)) {
    const zoneResults = await Promise.all(
      provider.zones.map(zone => checkDnsbl(ip, zone))
    );
    
    const listed = zoneResults.some(result => result);
    if (listed) listedCount++;

    blacklists.push({
      provider: key,
      name: provider.name,
      url: provider.url,
      listed,
      zones: provider.zones,
    });
  }

  // Determine overall reputation
  let overall: 'good' | 'fair' | 'poor' = 'good';
  if (listedCount > 2) {
    overall = 'poor';
  } else if (listedCount > 0) {
    overall = 'fair';
  }

  const status: ReputationStatus = {
    ip,
    overall,
    blacklists,
    listedCount,
    totalChecked: blacklists.length,
    lastChecked: new Date(),
  };

  // Store in database
  try {
    const db = getDatabase();
    db.prepare(`
      INSERT INTO ip_reputation (ip, overall_status, listed_count, total_checked, checked_at)
      VALUES (?, ?, ?, ?, datetime('now'))
    `).run(ip, overall, listedCount, blacklists.length);
  } catch (error) {
    logger.error('Failed to store reputation check', { error });
  }

  return status;
}

/**
 * Get IP warming recommendations
 */
export function getWarmingRecommendations(
  daysSinceStart: number,
  currentVolume: number
): { recommendedVolume: number; phase: string; tips: string[] } {
  // Standard IP warming schedule
  const warmingSchedule = [
    { day: 1, volume: 50 },
    { day: 2, volume: 100 },
    { day: 3, volume: 200 },
    { day: 4, volume: 400 },
    { day: 5, volume: 600 },
    { day: 6, volume: 800 },
    { day: 7, volume: 1000 },
    { day: 14, volume: 2000 },
    { day: 21, volume: 5000 },
    { day: 30, volume: 10000 },
  ];

  // Find current phase
  let phase = 'initial';
  let recommendedVolume = 50;

  for (const stage of warmingSchedule) {
    if (daysSinceStart >= stage.day) {
      recommendedVolume = stage.volume;
    }
  }

  if (daysSinceStart < 7) {
    phase = 'initial';
  } else if (daysSinceStart < 14) {
    phase = 'building';
  } else if (daysSinceStart < 30) {
    phase = 'established';
  } else {
    phase = 'mature';
  }

  const tips: string[] = [];

  if (currentVolume > recommendedVolume) {
    tips.push(`⚠️ You're sending ${currentVolume} emails/day, but recommended is ${recommendedVolume}. Slow down to avoid blocks.`);
  }

  if (phase === 'initial') {
    tips.push('📧 Start with your most engaged recipients (recent openers/clickers)');
    tips.push('⏰ Send consistently - same time every day');
    tips.push('🎯 Keep complaint rate below 0.1%');
    tips.push('📊 Monitor bounce rates closely');
  }

  if (phase === 'building') {
    tips.push('📈 Gradually increase volume by 25-50% per day');
    tips.push('🌍 Start diversifying recipient domains');
    tips.push('✅ Maintain high engagement rates');
  }

  if (daysSinceStart > 7) {
    tips.push('🔍 Check blacklist status weekly');
    tips.push('📉 Watch for delivery rate drops');
  }

  return {
    recommendedVolume,
    phase,
    tips,
  };
}

/**
 * Calculate sender score (0-100)
 */
export function calculateSenderScore(metrics: {
  bounceRate: number;
  complaintRate: number;
  spamTrapHits: number;
  volume: number;
  blacklistCount: number;
}): number {
  let score = 100;

  // Bounce rate penalty (max -30)
  if (metrics.bounceRate > 0.05) {
    score -= 30;
  } else if (metrics.bounceRate > 0.02) {
    score -= 15;
  } else if (metrics.bounceRate > 0.01) {
    score -= 5;
  }

  // Complaint rate penalty (max -40)
  if (metrics.complaintRate > 0.005) {
    score -= 40;
  } else if (metrics.complaintRate > 0.001) {
    score -= 20;
  } else if (metrics.complaintRate > 0.0005) {
    score -= 10;
  }

  // Spam trap penalty (max -20)
  if (metrics.spamTrapHits > 10) {
    score -= 20;
  } else if (metrics.spamTrapHits > 5) {
    score -= 10;
  } else if (metrics.spamTrapHits > 0) {
    score -= 5;
  }

  // Blacklist penalty (max -10)
  score -= Math.min(metrics.blacklistCount * 5, 10);

  // Volume bonus (small senders get slight penalty)
  if (metrics.volume < 100) {
    score -= 5;
  }

  return Math.max(0, Math.min(100, score));
}

/**
 * Get reputation status description
 */
export function getReputationDescription(score: number): { label: string; color: string; advice: string } {
  if (score >= 90) {
    return {
      label: 'Excellent',
      color: 'success',
      advice: 'Your reputation is excellent. Maintain current practices.',
    };
  } else if (score >= 70) {
    return {
      label: 'Good',
      color: 'success',
      advice: 'Good reputation. Monitor bounce and complaint rates.',
    };
  } else if (score >= 50) {
    return {
      label: 'Fair',
      color: 'warning',
      advice: 'Fair reputation. Review sending practices and list hygiene.',
    };
  } else if (score >= 30) {
    return {
      label: 'Poor',
      color: 'error',
      advice: 'Poor reputation. Immediate action needed. Clean your list and reduce volume.',
    };
  } else {
    return {
      label: 'Critical',
      color: 'error',
      advice: 'Critical reputation. Stop sending immediately and fix issues.',
    };
  }
}

/**
 * Store delivery metrics for reputation tracking
 */
export function storeDeliveryMetrics(userId: number, metrics: {
  sent: number;
  delivered: number;
  bounced: number;
  complained: number;
  opened: number;
  clicked: number;
}): void {
  try {
    const db = getDatabase();
    
    // Calculate rates
    const bounceRate = metrics.sent > 0 ? metrics.bounced / metrics.sent : 0;
    const complaintRate = metrics.sent > 0 ? metrics.complained / metrics.sent : 0;
    const openRate = metrics.delivered > 0 ? metrics.opened / metrics.delivered : 0;
    const clickRate = metrics.delivered > 0 ? metrics.clicked / metrics.delivered : 0;

    db.prepare(`
      INSERT INTO delivery_metrics (
        user_id, date, sent, delivered, bounced, complained, opened, clicked,
        bounce_rate, complaint_rate, open_rate, click_rate
      ) VALUES (?, date('now'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      metrics.sent,
      metrics.delivered,
      metrics.bounced,
      metrics.complained,
      metrics.opened,
      metrics.clicked,
      bounceRate,
      complaintRate,
      openRate,
      clickRate
    );
  } catch (error) {
    logger.error('Failed to store delivery metrics', { error });
  }
}

/**
 * Get reputation history
 */
export function getReputationHistory(ip: string, days: number = 30): any[] {
  try {
    const db = getDatabase();
    return db.prepare(`
      SELECT * FROM ip_reputation
      WHERE ip = ? AND checked_at >= date('now', '-${days} days')
      ORDER BY checked_at DESC
    `).all(ip);
  } catch (error) {
    logger.error('Failed to get reputation history', { error });
    return [];
  }
}
