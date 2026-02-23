/**
 * TLS Certificate Management
 * 
 * Automatic Let's Encrypt certificate generation and renewal
 * For home users who need HTTPS without manual certificate management
 */

import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from './logger';
import { getDatabase } from '../database';

// Certificate storage paths
const CERT_DIR = path.join(process.cwd(), 'certs');
const LETSENCRYPT_DIR = path.join(CERT_DIR, 'letsencrypt');

// Let's Encrypt configuration
const LE_CONFIG = {
  production: false, // Set to true for production
  agreeTos: true,
  email: '', // Will be set from user config
  domains: [] as string[],
  communityMember: true,
  telemetry: false,
};

/**
 * Certificate manager class
 */
export class CertificateManager {
  private certDir: string;
  private leDir: string;

  constructor() {
    this.certDir = CERT_DIR;
    this.leDir = LETSENCRYPT_DIR;
    this.ensureDirectories();
  }

  /**
   * Ensure certificate directories exist
   */
  private ensureDirectories(): void {
    if (!fs.existsSync(this.certDir)) {
      fs.mkdirSync(this.certDir, { recursive: true });
    }
    if (!fs.existsSync(this.leDir)) {
      fs.mkdirSync(this.leDir, { recursive: true });
    }
  }

  /**
   * Check if certificates exist and are valid
   */
  public hasValidCertificates(): boolean {
    const certPath = path.join(this.certDir, 'fullchain.pem');
    const keyPath = path.join(this.certDir, 'privkey.pem');

    if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
      return false;
    }

    // Check if certificate is expired or expiring soon
    try {
      const cert = fs.readFileSync(certPath, 'utf8');
      const expiryDate = this.getCertificateExpiry(cert);
      const daysUntilExpiry = Math.floor((expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
      
      logger.info(`Certificate expires in ${daysUntilExpiry} days`);
      
      // Renew if expiring in less than 30 days
      return daysUntilExpiry > 30;
    } catch (error) {
      logger.error('Error checking certificate validity:', error);
      return false;
    }
  }

  /**
   * Get certificate expiry date from PEM
   */
  private getCertificateExpiry(certPem: string): Date {
    try {
      // Use OpenSSL to get expiry date
      const result = execSync(`echo "${certPem}" | openssl x509 -noout -enddate`, {
        encoding: 'utf8',
        timeout: 5000,
      });
      
      // Parse the date from "notAfter=Dec 31 23:59:59 2024 GMT"
      const match = result.match(/notAfter=(.+)/);
      if (match) {
        return new Date(match[1]);
      }
      
      throw new Error('Could not parse certificate expiry');
    } catch (error) {
      logger.error('Error parsing certificate expiry:', error);
      // Return date in the past to force renewal
      return new Date(0);
    }
  }

  /**
   * Generate self-signed certificate (fallback)
   */
  public generateSelfSignedCertificate(domain: string): boolean {
    try {
      logger.info(`Generating self-signed certificate for ${domain}`);
      
      const keyPath = path.join(this.certDir, 'privkey.pem');
      const certPath = path.join(this.certDir, 'fullchain.pem');
      
      // Generate private key
      execSync(`openssl genrsa -out "${keyPath}" 2048`, {
        timeout: 30000,
      });
      
      // Generate certificate signing request
      const csrPath = path.join(this.certDir, 'request.csr');
      execSync(
        `openssl req -new -key "${keyPath}" -out "${csrPath}" ` +
        `-subj "/CN=${domain}/O=TPT Email Provider/C=NZ"`,
        { timeout: 30000 }
      );
      
      // Generate self-signed certificate (valid for 1 year)
      execSync(
        `openssl x509 -req -days 365 -in "${csrPath}" -signkey "${keyPath}" ` +
        `-out "${certPath}"`,
        { timeout: 30000 }
      );
      
      // Clean up CSR
      fs.unlinkSync(csrPath);
      
      logger.info('Self-signed certificate generated successfully');
      return true;
    } catch (error) {
      logger.error('Error generating self-signed certificate:', error);
      return false;
    }
  }

  /**
   * Request Let's Encrypt certificate using ACME HTTP-01 challenge
   * 
   * Note: This is a simplified implementation. In production, use
   * a proper ACME client like greenlock or acme-client
   */
  public async requestLetsEncryptCertificate(
    domain: string,
    email: string
  ): Promise<{ success: boolean; message: string }> {
    try {
      logger.info(`Requesting Let's Encrypt certificate for ${domain}`);
      
      // Check if certbot is installed
      try {
        execSync('certbot --version', { timeout: 5000 });
      } catch (error) {
        return {
          success: false,
          message: 'Certbot not installed. Please install certbot first.',
        };
      }

      // Request certificate using certbot
      // This requires the server to be accessible on port 80 for HTTP-01 challenge
      const result = execSync(
        `certbot certonly --standalone ` +
        `--agree-tos ` +
        `--email ${email} ` +
        `--domain ${domain} ` +
        `--non-interactive ` +
        `--keep-until-expiring ` +
        `--expand`,
        {
          timeout: 120000,
          encoding: 'utf8',
        }
      );

      logger.info('Certbot output:', result);

      // Copy certificates to our cert directory
      const leCertPath = `/etc/letsencrypt/live/${domain}/fullchain.pem`;
      const leKeyPath = `/etc/letsencrypt/live/${domain}/privkey.pem`;
      
      if (fs.existsSync(leCertPath) && fs.existsSync(leKeyPath)) {
        fs.copyFileSync(leCertPath, path.join(this.certDir, 'fullchain.pem'));
        fs.copyFileSync(leKeyPath, path.join(this.certDir, 'privkey.pem'));
        
        // Store certificate info in database
        this.storeCertificateInfo(domain, email, 'letsencrypt');
        
        return {
          success: true,
          message: `Certificate obtained successfully for ${domain}`,
        };
      }

      return {
        success: false,
        message: 'Certificate files not found after certbot execution',
      };
    } catch (error: any) {
      logger.error('Error requesting Let\'s Encrypt certificate:', error);
      return {
        success: false,
        message: `Failed to obtain certificate: ${error.message}`,
      };
    }
  }

  /**
   * Store certificate information in database
   */
  private storeCertificateInfo(domain: string, email: string, type: string): void {
    try {
      const db = getDatabase();
      
      db.prepare(`
        INSERT OR REPLACE INTO certificates (
          domain, email, type, issued_at, expires_at, auto_renew, created_at
        ) VALUES (?, ?, ?, datetime('now'), datetime('now', '+90 days'), 1, datetime('now'))
      `).run(domain, email, type);
      
      logger.info(`Certificate info stored for ${domain}`);
    } catch (error) {
      logger.error('Error storing certificate info:', error);
    }
  }

  /**
   * Renew certificates
   */
  public async renewCertificates(): Promise<{ success: boolean; renewed: string[]; failed: string[] }> {
    const renewed: string[] = [];
    const failed: string[] = [];

    try {
      // Check if certbot is installed
      try {
        execSync('certbot --version', { timeout: 5000 });
      } catch (error) {
        return {
          success: false,
          renewed: [],
          failed: ['Certbot not installed'],
        };
      }

      // Renew all certificates
      const result = execSync('certbot renew --quiet', {
        timeout: 120000,
        encoding: 'utf8',
      });

      logger.info('Certbot renew output:', result);

      // Get list of domains from database
      const db = getDatabase();
      const domains = db.prepare(`
        SELECT domain FROM certificates WHERE type = 'letsencrypt' AND auto_renew = 1
      `).all() as Array<{ domain: string }>;

      // Copy renewed certificates
      for (const { domain } of domains) {
        const leCertPath = `/etc/letsencrypt/live/${domain}/fullchain.pem`;
        const leKeyPath = `/etc/letsencrypt/live/${domain}/privkey.pem`;
        
        if (fs.existsSync(leCertPath) && fs.existsSync(leKeyPath)) {
          fs.copyFileSync(leCertPath, path.join(this.certDir, 'fullchain.pem'));
          fs.copyFileSync(leKeyPath, path.join(this.certDir, 'privkey.pem'));
          
          // Update expiry in database
          db.prepare(`
            UPDATE certificates SET 
              expires_at = datetime('now', '+90 days'),
              last_renewed_at = datetime('now')
            WHERE domain = ?
          `).run(domain);
          
          renewed.push(domain);
          logger.info(`Certificate renewed for ${domain}`);
        } else {
          failed.push(domain);
        }
      }

      return {
        success: failed.length === 0,
        renewed,
        failed,
      };
    } catch (error: any) {
      logger.error('Error renewing certificates:', error);
      return {
        success: false,
        renewed,
        failed: [...failed, error.message],
      };
    }
  }

  /**
   * Get certificate paths
   */
  public getCertificatePaths(): { cert: string; key: string } | null {
    const certPath = path.join(this.certDir, 'fullchain.pem');
    const keyPath = path.join(this.certDir, 'privkey.pem');

    if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
      return { cert: certPath, key: keyPath };
    }

    return null;
  }

  /**
   * Get certificate status
   */
  public getCertificateStatus(): {
    hasCertificate: boolean;
    type: string | null;
    domain: string | null;
    expiresAt: string | null;
    daysUntilExpiry: number | null;
    autoRenew: boolean;
  } {
    try {
      const db = getDatabase();
      const cert = db.prepare(`
        SELECT * FROM certificates ORDER BY created_at DESC LIMIT 1
      `).get() as {
        domain: string;
        type: string;
        expires_at: string;
        auto_renew: number;
      } | undefined;

      if (!cert) {
        return {
          hasCertificate: false,
          type: null,
          domain: null,
          expiresAt: null,
          daysUntilExpiry: null,
          autoRenew: false,
        };
      }

      const expiryDate = new Date(cert.expires_at);
      const daysUntilExpiry = Math.floor((expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24));

      return {
        hasCertificate: true,
        type: cert.type,
        domain: cert.domain,
        expiresAt: cert.expires_at,
        daysUntilExpiry,
        autoRenew: !!cert.auto_renew,
      };
    } catch (error) {
      logger.error('Error getting certificate status:', error);
      return {
        hasCertificate: false,
        type: null,
        domain: null,
        expiresAt: null,
        daysUntilExpiry: null,
        autoRenew: false,
      };
    }
  }

  /**
   * Setup auto-renewal cron job
   */
  public setupAutoRenewal(): void {
    // This would typically set up a scheduled task on Windows
    // For now, we'll just log that it should be done
    logger.info('Auto-renewal should be set up via Windows Task Scheduler');
    logger.info('Run: certbot renew --quiet twice daily');
  }
}

// Export singleton
export const certManager = new CertificateManager();

// Export convenience functions
export function hasValidCertificates(): boolean {
  return certManager.hasValidCertificates();
}

export function getCertificatePaths(): { cert: string; key: string } | null {
  return certManager.getCertificatePaths();
}

export function getCertificateStatus() {
  return certManager.getCertificateStatus();
}
