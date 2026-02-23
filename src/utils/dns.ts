/**
 * DNS Utilities for Email Deliverability
 */

import dns from 'dns';
import { promisify } from 'util';
import { logger } from './logger';

// Promisify DNS functions
const resolveMx = promisify(dns.resolveMx);
const resolveTxt = promisify(dns.resolveTxt);
const resolvePtr = promisify(dns.resolvePtr);
const reverse = promisify(dns.reverse);
const lookup = promisify(dns.lookup);

export interface MxRecord {
  exchange: string;
  priority: number;
}

export interface DnsValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  records: {
    mx?: MxRecord[];
    spf?: string[];
    dkim?: string[];
    dmarc?: string[];
    ptr?: string[];
  };
}

/**
 * Lookup MX records for a domain
 */
export async function lookupMxRecords(domain: string): Promise<MxRecord[]> {
  try {
    const records = await resolveMx(domain);
    return records.sort((a, b) => a.priority - b.priority);
  } catch (error) {
    logger.warn(`Failed to lookup MX records for ${domain}`, { error });
    return [];
  }
}

/**
 * Lookup TXT records for a domain
 */
export async function lookupTxtRecords(domain: string): Promise<string[]> {
  try {
    const records = await resolveTxt(domain);
    return records.map(r => r.join(''));
  } catch (error) {
    return [];
  }
}

/**
 * Lookup PTR record for an IP
 */
export async function lookupPtr(ip: string): Promise<string[]> {
  try {
    return await reverse(ip);
  } catch (error) {
    return [];
  }
}

/**
 * Validate SPF record
 */
export function validateSpfRecord(records: string[]): { valid: boolean; record?: string; errors: string[] } {
  const spfRecord = records.find(r => r.startsWith('v=spf1'));
  
  if (!spfRecord) {
    return { valid: false, errors: ['No SPF record found'] };
  }

  const errors: string[] = [];

  // Check for multiple SPF records
  const spfRecords = records.filter(r => r.startsWith('v=spf1'));
  if (spfRecords.length > 1) {
    errors.push('Multiple SPF records found - should only have one');
  }

  // Check for +all (dangerous)
  if (spfRecord.includes('+all') || spfRecord.includes(' +all')) {
    errors.push('SPF record allows all senders (+all) - security risk');
  }

  // Check for ?all (neutral)
  if (spfRecord.includes('?all')) {
    errors.push('SPF record is neutral (?all) - not recommended');
  }

  // Check for ~all or -all (recommended)
  if (!spfRecord.includes('~all') && !spfRecord.includes('-all')) {
    errors.push('SPF record should end with ~all or -all');
  }

  // Check for include mechanism
  if (!spfRecord.includes('include:') && !spfRecord.includes('ip4:') && !spfRecord.includes('ip6:')) {
    errors.push('SPF record has no valid mechanisms');
  }

  // Check record length
  if (spfRecord.length > 255) {
    errors.push('SPF record exceeds 255 characters');
  }

  return {
    valid: errors.length === 0,
    record: spfRecord,
    errors,
  };
}

/**
 * Validate DKIM record
 */
export function validateDkimRecord(records: string[], selector: string): { valid: boolean; record?: string; errors: string[] } {
  const dkimRecord = records.find(r => r.includes('v=DKIM1'));
  
  if (!dkimRecord) {
    return { valid: false, errors: [`No DKIM record found for selector: ${selector}`] };
  }

  const errors: string[] = [];

  // Check for required version
  if (!dkimRecord.includes('v=DKIM1')) {
    errors.push('DKIM record missing version (v=DKIM1)');
  }

  // Check for public key
  if (!dkimRecord.includes('p=')) {
    errors.push('DKIM record missing public key (p=)');
  }

  // Check for empty key
  if (dkimRecord.includes('p=;') || dkimRecord.match(/p=\s*;/)) {
    errors.push('DKIM record has empty public key (revoked)');
  }

  // Check key length indication
  const keyMatch = dkimRecord.match(/p=([A-Za-z0-9+/=]+)/);
  if (keyMatch) {
    const key = keyMatch[1];
    // Rough estimate: base64 encoded 1024-bit key is ~175 chars, 2048-bit is ~350 chars
    if (key.length < 100) {
      errors.push('DKIM key appears too short (should be at least 1024 bits)');
    }
  }

  return {
    valid: errors.length === 0,
    record: dkimRecord,
    errors,
  };
}

/**
 * Validate DMARC record
 */
export function validateDmarcRecord(records: string[]): { valid: boolean; record?: string; errors: string[]; policy?: string } {
  const dmarcRecord = records.find(r => r.startsWith('v=DMARC1'));
  
  if (!dmarcRecord) {
    return { valid: false, errors: ['No DMARC record found'] };
  }

  const errors: string[] = [];

  // Check for required version
  if (!dmarcRecord.includes('v=DMARC1')) {
    errors.push('DMARC record missing version');
  }

  // Check for policy
  const policyMatch = dmarcRecord.match(/p=(\w+)/);
  if (!policyMatch) {
    errors.push('DMARC record missing policy (p=)');
  }

  const policy = policyMatch?.[1];
  const validPolicies = ['none', 'quarantine', 'reject'];
  if (policy && !validPolicies.includes(policy)) {
    errors.push(`Invalid DMARC policy: ${policy}`);
  }

  // Check for reporting address
  if (!dmarcRecord.includes('rua=')) {
    errors.push('DMARC record missing reporting address (rua=)');
  }

  // Check percentage
  const pctMatch = dmarcRecord.match(/pct=(\d+)/);
  if (pctMatch) {
    const pct = parseInt(pctMatch[1]);
    if (pct < 0 || pct > 100) {
      errors.push('DMARC percentage must be between 0 and 100');
    }
  }

  return {
    valid: errors.length === 0,
    record: dmarcRecord,
    errors,
    policy,
  };
}

/**
 * Validate reverse DNS (PTR) record
 */
export function validatePtrRecord(ptrRecords: string[], expectedHostname: string): { valid: boolean; errors: string[] } {
  if (ptrRecords.length === 0) {
    return { valid: false, errors: ['No PTR record found'] };
  }

  const errors: string[] = [];

  // Check if any PTR matches expected
  const matches = ptrRecords.some(ptr => 
    ptr.toLowerCase() === expectedHostname.toLowerCase() ||
    ptr.toLowerCase().endsWith('.' + expectedHostname.toLowerCase())
  );

  if (!matches) {
    errors.push(`PTR record does not match expected hostname: ${expectedHostname}`);
    errors.push(`Found: ${ptrRecords.join(', ')}`);
  }

  // Check for multiple PTR records (not recommended)
  if (ptrRecords.length > 1) {
    errors.push('Multiple PTR records found - should only have one');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Full DNS validation for email domain
 */
export async function validateEmailDomain(domain: string, serverIp?: string): Promise<DnsValidationResult> {
  const result: DnsValidationResult = {
    valid: true,
    errors: [],
    warnings: [],
    records: {},
  };

  // Lookup MX records
  result.records.mx = await lookupMxRecords(domain);
  if (result.records.mx.length === 0) {
    result.errors.push('No MX records found - cannot receive email');
    result.valid = false;
  }

  // Lookup TXT records (SPF, DKIM, DMARC)
  const txtRecords = await lookupTxtRecords(domain);
  result.records.spf = txtRecords.filter(r => r.startsWith('v=spf1'));
  result.records.dmarc = txtRecords.filter(r => r.startsWith('v=DMARC1'));

  // Validate SPF
  if (result.records.spf.length === 0) {
    result.warnings.push('No SPF record found - email may be marked as spam');
  } else {
    const spfValidation = validateSpfRecord(txtRecords);
    if (!spfValidation.valid) {
      result.errors.push(...spfValidation.errors);
      result.valid = false;
    }
  }

  // Validate DMARC
  if (result.records.dmarc.length === 0) {
    result.warnings.push('No DMARC record found - recommended for email authentication');
  } else {
    const dmarcValidation = validateDmarcRecord(txtRecords);
    if (!dmarcValidation.valid) {
      result.errors.push(...dmarcValidation.errors);
    }
    if (dmarcValidation.policy === 'none') {
      result.warnings.push('DMARC policy is "none" - consider upgrading to "quarantine" or "reject"');
    }
  }

  // Check PTR if server IP provided
  if (serverIp) {
    result.records.ptr = await lookupPtr(serverIp);
    if (result.records.ptr.length === 0) {
      result.warnings.push('No PTR (reverse DNS) record found - may affect deliverability');
    }
  }

  return result;
}

/**
 * Generate SPF record recommendation
 */
export function generateSpfRecord(ipAddresses: string[], includeDomains: string[] = []): string {
  const parts = ['v=spf1'];
  
  // Add IP addresses
  ipAddresses.forEach(ip => {
    if (ip.includes(':')) {
      parts.push(`ip6:${ip}`);
    } else {
      parts.push(`ip4:${ip}`);
    }
  });

  // Add includes
  includeDomains.forEach(domain => {
    parts.push(`include:${domain}`);
  });

  // Default to soft fail
  parts.push('~all');

  return parts.join(' ');
}

/**
 * Generate DMARC record recommendation
 */
export function generateDmarcRecord(domain: string, policy: 'none' | 'quarantine' | 'reject' = 'none'): string {
  const rua = `mailto:dmarc@${domain}`;
  return `v=DMARC1; p=${policy}; rua=${rua}; ruf=${rua}; fo=1; adkim=r; aspf=r;`;
}

/**
 * Check if domain has valid email DNS setup
 */
export async function isDomainEmailReady(domain: string): Promise<boolean> {
  try {
    const validation = await validateEmailDomain(domain);
    return !!(validation.valid && validation.records.mx && validation.records.mx.length > 0);
  } catch (error) {
    return false;
  }
}


/**
 * Get DNS record TTL
 */
export async function getDnsTtl(domain: string, type: 'MX' | 'TXT' | 'NS'): Promise<number> {
  // This is a placeholder - Node.js DNS doesn't expose TTL directly
  // Would need to use a lower-level DNS library like native-dns
  return 3600; // Default 1 hour
}
