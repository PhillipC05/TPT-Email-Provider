import * as net from 'net';
import * as tls from 'tls';
import * as dns from 'dns';
import { promisify } from 'util';
import { config } from '../../config';
import { smtpLogger } from '../../utils/logger';

const dnsResolveMx = promisify(dns.resolveMx);

// SMTP client connection pool
interface SmtpConnection {
  socket: net.Socket;
  isTls: boolean;
  lastUsed: number;
  domain: string;
}

interface EmailMessage {
  from: string;
  to: string[];
  subject: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  messageId: string;
}

export interface DeliveryResult {
  success: boolean;
  recipient: string;
  responseCode?: number;
  responseMessage?: string;
  error?: string;
  retryable: boolean;
}


/**
 * SMTP Client for sending emails to external servers
 */
export class SmtpClient {
  private connectionPool: Map<string, SmtpConnection> = new Map();
  private connectionTimeout = 30000; // 30 seconds

  private greetingTimeout = 10000; // 10 seconds

  /**
   * Send email to recipients
   */
  public async sendEmail(message: EmailMessage): Promise<DeliveryResult[]> {
    const results: DeliveryResult[] = [];

    // Group recipients by domain for efficient delivery
    const domainGroups = this.groupByDomain(message.to);

    for (const [domain, recipients] of domainGroups) {
      try {
        const domainResults = await this.deliverToDomain(domain, recipients, message);
        results.push(...domainResults);
      } catch (error) {
        // All recipients to this domain failed
        for (const recipient of recipients) {
          results.push({
            success: false,
            recipient,
            error: `Domain delivery failed: ${(error as Error).message}`,
            retryable: true,
          });
        }
      }
    }

    return results;
  }

  /**
   * Group recipients by domain
   */
  private groupByDomain(recipients: string[]): Map<string, string[]> {
    const groups = new Map<string, string[]>();

    for (const recipient of recipients) {
      const domain = recipient.split('@')[1];
      if (!domain) continue;

      if (!groups.has(domain)) {
        groups.set(domain, []);
      }
      groups.get(domain)!.push(recipient);
    }

    return groups;
  }

  /**
   * Deliver email to all recipients at a specific domain
   */
  private async deliverToDomain(
    domain: string,
    recipients: string[],
    message: EmailMessage
  ): Promise<DeliveryResult[]> {
    smtpLogger.info(`Delivering to domain: ${domain}, recipients: ${recipients.length}`);

    // Get MX records for domain
    const mxRecords = await this.getMxRecords(domain);
    if (mxRecords.length === 0) {
      throw new Error(`No MX records found for domain: ${domain}`);
    }

    // Try each MX record in priority order
    for (const mx of mxRecords) {
      try {
        const results = await this.tryDeliverToMx(mx.exchange, recipients, message);
        
        // Check if all succeeded
        const allSuccess = results.every(r => r.success);
        if (allSuccess) {
          return results;
        }

        // Some failed - check if they're retryable
        const hasRetryable = results.some(r => !r.success && r.retryable);
        if (!hasRetryable) {
          // Permanent failures - don't try next MX
          return results;
        }

        // Retryable failures - try next MX
        smtpLogger.warn(`Retryable failures to ${mx.exchange}, trying next MX`);
      } catch (error) {
        smtpLogger.error(`Failed to deliver to ${mx.exchange}: ${error}`);
        // Try next MX
        continue;
      }
    }

    // All MX records failed
    return recipients.map(recipient => ({
      success: false,
      recipient,
      error: 'All MX records exhausted',
      retryable: true,
    }));
  }

  /**
   * Get MX records for domain, sorted by priority
   */
  private async getMxRecords(domain: string): Promise<{ exchange: string; priority: number }[]> {
    try {
      const records = await dnsResolveMx(domain);
      
      // Sort by priority (lower = higher priority)
      return records.sort((a, b) => a.priority - b.priority);
    } catch (error) {
      smtpLogger.error(`DNS MX lookup failed for ${domain}: ${error}`);
      
      // Fallback to domain itself (A record)
      return [{ exchange: domain, priority: 0 }];
    }
  }

  /**
   * Try delivering to a specific MX server
   */
  private async tryDeliverToMx(
    mxHost: string,
    recipients: string[],
    message: EmailMessage
  ): Promise<DeliveryResult[]> {
    const results: DeliveryResult[] = [];
    let socket: net.Socket | null = null;

    try {
      // Connect to MX server
      socket = await this.connectToServer(mxHost);
      
      // Read greeting
      const greeting = await this.readResponse(socket, this.greetingTimeout);
      if (!greeting.startsWith('220')) {
        throw new Error(`Bad greeting: ${greeting}`);
      }

      // Send EHLO
      const ehloResponse = await this.sendCommand(socket, `EHLO ${config.DOMAIN}`);
      if (!ehloResponse.startsWith('250')) {
        // Try HELO
        const heloResponse = await this.sendCommand(socket, `HELO ${config.DOMAIN}`);
        if (!heloResponse.startsWith('250')) {
          throw new Error(`EHLO/HELO rejected: ${ehloResponse}`);
        }
      }

      // Check for STARTTLS support
      const supportsTls = ehloResponse.includes('STARTTLS');
      if (supportsTls) {
        // Upgrade to TLS
        const tlsResponse = await this.sendCommand(socket, 'STARTTLS');
        if (tlsResponse.startsWith('220')) {
          socket = await this.upgradeToTls(socket, mxHost);
          
          // Re-send EHLO after TLS
          await this.sendCommand(socket, `EHLO ${config.DOMAIN}`);
        }
      }

      // Send MAIL FROM
      const mailFromResponse = await this.sendCommand(socket, `MAIL FROM:<${message.from}>`);
      if (!mailFromResponse.startsWith('250')) {
        throw new Error(`MAIL FROM rejected: ${mailFromResponse}`);
      }

      // Send RCPT TO for each recipient
      const acceptedRecipients: string[] = [];
      for (const recipient of recipients) {
        const rcptResponse = await this.sendCommand(socket, `RCPT TO:<${recipient}>`);
        if (rcptResponse.startsWith('250')) {
          acceptedRecipients.push(recipient);
        } else {
          results.push({
            success: false,
            recipient,
            responseCode: parseInt(rcptResponse.substring(0, 3)),
            responseMessage: rcptResponse,
            retryable: rcptResponse.startsWith('4'),
          });
        }
      }

      if (acceptedRecipients.length === 0) {
        // No recipients accepted
        await this.sendCommand(socket, 'QUIT');
        return results;
      }

      // Send DATA
      const dataResponse = await this.sendCommand(socket, 'DATA');
      if (!dataResponse.startsWith('354')) {
        throw new Error(`DATA rejected: ${dataResponse}`);
      }

      // Build email content
      const emailData = this.buildEmailData(message);
      
      // Send email data
      await this.writeLine(socket, emailData);
      await this.writeLine(socket, '.');

      // Read response
      const dataCompleteResponse = await this.readResponse(socket, this.connectionTimeout);
      
      // Parse response for each recipient
      for (const recipient of acceptedRecipients) {
        const success = dataCompleteResponse.startsWith('250');
        results.push({
          success,
          recipient,
          responseCode: parseInt(dataCompleteResponse.substring(0, 3)),
          responseMessage: dataCompleteResponse,
          retryable: !success && dataCompleteResponse.startsWith('4'),
        });
      }

      // Send QUIT
      await this.sendCommand(socket, 'QUIT');

    } catch (error) {
      // Connection-level failure - all recipients failed
      for (const recipient of recipients) {
        if (!results.find(r => r.recipient === recipient)) {
          results.push({
            success: false,
            recipient,
            error: (error as Error).message,
            retryable: true,
          });
        }
      }
    } finally {
      if (socket) {
        socket.end();
      }
    }

    return results;
  }

  /**
   * Connect to SMTP server
   */
  private connectToServer(host: string, port = 25): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      const socket = new net.Socket();
      
      const timeout = setTimeout(() => {
        socket.destroy();
        reject(new Error(`Connection timeout to ${host}:${port}`));
      }, this.connectionTimeout);

      socket.connect(port, host, () => {
        clearTimeout(timeout);
        resolve(socket);
      });

      socket.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });
  }

  /**
   * Upgrade socket to TLS
   */
  private upgradeToTls(socket: net.Socket, host: string): Promise<tls.TLSSocket> {
    return new Promise((resolve, reject) => {
      const tlsSocket = tls.connect({
        socket,
        servername: host,
        rejectUnauthorized: false, // Allow self-signed certs for MX servers
      }, () => {
        resolve(tlsSocket);
      });

      tlsSocket.on('error', (err) => {
        reject(err);
      });
    });
  }

  /**
   * Send SMTP command and read response
   */
  private async sendCommand(socket: net.Socket, command: string): Promise<string> {
    await this.writeLine(socket, command);
    return this.readResponse(socket, this.connectionTimeout);
  }

  /**
   * Write line to socket
   */
  private writeLine(socket: net.Socket, line: string): Promise<void> {
    return new Promise((resolve, reject) => {
      socket.write(line + '\r\n', (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  /**
   * Read response from socket
   */
  private readResponse(socket: net.Socket, timeout: number): Promise<string> {
    return new Promise((resolve, reject) => {
      let buffer = '';
      const timeoutId = setTimeout(() => {
        reject(new Error('Response timeout'));
      }, timeout);

      const onData = (data: Buffer) => {
        buffer += data.toString();
        
        // Check if we have a complete response
        const lines = buffer.split('\r\n');
        for (let i = 0; i < lines.length - 1; i++) {
          const line = lines[i];
          // Last line of multi-line response starts with 'nnn ' (space after code)
          // Single line response also starts with 'nnn '
          if (line.match(/^\d{3} /)) {
            clearTimeout(timeoutId);
            socket.off('data', onData);
            resolve(line);
            return;
          }
        }
      };

      socket.on('data', onData);
    });
  }

  /**
   * Build email data from message
   */
  private buildEmailData(message: EmailMessage): string {
    const lines: string[] = [];

    // Headers
    lines.push(`Message-ID: <${message.messageId}@${config.DOMAIN}>`);
    lines.push(`From: ${message.from}`);
    lines.push(`To: ${message.to.join(', ')}`);
    lines.push(`Subject: ${message.subject}`);
    lines.push(`Date: ${new Date().toUTCString()}`);
    lines.push(`MIME-Version: 1.0`);

    // Custom headers
    if (message.headers) {
      for (const [key, value] of Object.entries(message.headers)) {
        lines.push(`${key}: ${value}`);
      }
    }

    // Content-Type and body
    if (message.html && message.text) {
      // Multipart alternative
      const boundary = `----=_Part_${Date.now()}`;
      lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
      lines.push('');
      lines.push(`--${boundary}`);
      lines.push('Content-Type: text/plain; charset=UTF-8');
      lines.push('');
      lines.push(message.text);
      lines.push('');
      lines.push(`--${boundary}`);
      lines.push('Content-Type: text/html; charset=UTF-8');
      lines.push('');
      lines.push(message.html);
      lines.push('');
      lines.push(`--${boundary}--`);
    } else if (message.html) {
      lines.push('Content-Type: text/html; charset=UTF-8');
      lines.push('');
      lines.push(message.html);
    } else {
      lines.push('Content-Type: text/plain; charset=UTF-8');
      lines.push('');
      lines.push(message.text || '');
    }

    return lines.join('\r\n');
  }

  /**
   * Close all connections
   */
  public close(): void {
    for (const [, conn] of this.connectionPool) {
      conn.socket.end();
    }
    this.connectionPool.clear();
  }
}

// Export singleton
export const smtpClient = new SmtpClient();
