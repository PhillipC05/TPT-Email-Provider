import * as net from 'net';
import * as tls from 'tls';
import * as fs from 'fs';
import { EventEmitter } from 'events';
import { config } from '../../config';
import { logger, smtpLogger } from '../../utils/logger';
import { inboundQueue, isRedisAvailable } from '../../queue';
import { processInboundEmail } from '../../processors/inbound';
import { Job } from 'bull';



// SMTP Server implementation from scratch
export class SmtpServer extends EventEmitter {
  private server: net.Server | null = null;
  private tlsServer: tls.Server | null = null;
  private connections: Map<string, SmtpConnection> = new Map();
  private connectionId = 0;

  constructor() {
    super();
  }

  /**
   * Start the SMTP server
   */
  public async start(): Promise<void> {
    // Start plain SMTP server (port 25)
    await this.startPlainServer();
    
    // Start SMTP submission server (port 587)
    await this.startSubmissionServer();
    
    // Start SMTPS server (port 465)
    await this.startSmtpsServer();

    logger.info('✓ All SMTP servers started');
    smtpLogger.info('SMTP servers listening on ports 25, 587, 465');
  }

  /**
   * Start plain SMTP server (port 25)
   */
  private startPlainServer(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => {
        this.handleConnection(socket, false);
      });

      this.server.listen(config.SMTP_PORT, config.HOST, () => {
        smtpLogger.info(`Plain SMTP server listening on ${config.HOST}:${config.SMTP_PORT}`);
        resolve();
      });

      this.server.on('error', (err) => {
        smtpLogger.error(`Failed to start plain SMTP server: ${err.message}`);
        reject(err);
      });
    });
  }

  /**
   * Start SMTP submission server (port 587)
   */
  private startSubmissionServer(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = net.createServer((socket) => {
        this.handleConnection(socket, false, true); // Allow STARTTLS
      });

      server.listen(config.SMTP_SUBMISSION_PORT, config.HOST, () => {
        smtpLogger.info(`SMTP submission server listening on ${config.HOST}:${config.SMTP_SUBMISSION_PORT}`);
        resolve();
      });

      server.on('error', (err) => {
        smtpLogger.error(`Failed to start submission server: ${err.message}`);
        reject(err);
      });
    });
  }

  /**
   * Start SMTPS server (port 465)
   */
  private startSmtpsServer(): Promise<void> {
    return new Promise((resolve, reject) => {
      // Check if TLS certificates exist
      if (!fs.existsSync(config.paths.tlsKey) || !fs.existsSync(config.paths.tlsCert)) {
        smtpLogger.warn('TLS certificates not found, skipping SMTPS server');
        resolve();
        return;
      }

      const tlsOptions: tls.TlsOptions = {
        key: fs.readFileSync(config.paths.tlsKey),
        cert: fs.readFileSync(config.paths.tlsCert),
        ca: config.paths.tlsCa ? fs.readFileSync(config.paths.tlsCa) : undefined,
      };

      this.tlsServer = tls.createServer(tlsOptions, (socket) => {
        this.handleConnection(socket, true);
      });

      this.tlsServer.listen(config.SMTP_SSL_PORT, config.HOST, () => {
        smtpLogger.info(`SMTPS server listening on ${config.HOST}:${config.SMTP_SSL_PORT}`);
        resolve();
      });

      this.tlsServer.on('error', (err) => {
        smtpLogger.error(`Failed to start SMTPS server: ${err.message}`);
        reject(err);
      });
    });
  }

  /**
   * Handle new connection
   */
  private handleConnection(socket: net.Socket, isTls: boolean, allowStartTls = false): void {
    const id = ++this.connectionId;
    const remoteAddress = `${socket.remoteAddress}:${socket.remotePort}`;
    
    const connection = new SmtpConnection(id, socket, isTls, allowStartTls);
    this.connections.set(id.toString(), connection);

    smtpLogger.info(`New SMTP connection #${id} from ${remoteAddress} ${isTls ? '(TLS)' : ''}`);

    connection.on('close', () => {
      this.connections.delete(id.toString());
      smtpLogger.debug(`Connection #${id} closed`);
    });

    connection.on('error', (err) => {
      smtpLogger.error(`Connection #${id} error: ${err.message}`);
      this.connections.delete(id.toString());
    });

    // Send greeting
    connection.sendGreeting();
  }

  /**
   * Stop the SMTP server
   */
  public async stop(): Promise<void> {
    // Close all connections
    for (const [, connection] of this.connections) {
      connection.close();
    }
    this.connections.clear();

    // Close servers
    if (this.server) {
      this.server.close();
    }
    if (this.tlsServer) {
      this.tlsServer.close();
    }

    logger.info('SMTP servers stopped');
  }
}

/**
 * SMTP Connection handler
 */
class SmtpConnection extends EventEmitter {
  public id: number;
  public socket: net.Socket;
  public isTls: boolean;
  public allowStartTls: boolean;
  
  private state: SmtpState = SmtpState.CONNECTED;
  private buffer = '';
  private authenticated = false;
  private transaction: SmtpTransaction | null = null;

  constructor(id: number, socket: net.Socket, isTls: boolean, allowStartTls = false) {
    super();
    this.id = id;
    this.socket = socket;
    this.isTls = isTls;
    this.allowStartTls = allowStartTls;

    this.setupSocket();
  }

  private setupSocket(): void {
    this.socket.setEncoding('utf8');
    this.socket.setTimeout(300000); // 5 minute timeout

    this.socket.on('data', (data) => {
      this.handleIncomingData(data);
    });

    this.socket.on('close', () => {
      this.emit('close');
    });

    this.socket.on('error', (err) => {
      this.emit('error', err);
    });

    this.socket.on('timeout', () => {
      this.sendResponse(421, '4.4.2 Connection timed out');
      this.close();
    });
  }

  /**
   * Handle incoming data
   */
  private handleIncomingData(data: Buffer | string): void {
    this.buffer += data.toString();

    // Process complete lines
    let lineEnd = this.buffer.indexOf('\r\n');
    while (lineEnd !== -1) {
      const line = this.buffer.substring(0, lineEnd);
      this.buffer = this.buffer.substring(lineEnd + 2);
      
      this.processCommand(line);
      
      lineEnd = this.buffer.indexOf('\r\n');
    }

    // Prevent buffer overflow
    if (this.buffer.length > 100000) {
      this.sendResponse(500, '5.5.1 Line too long');
      this.buffer = '';
    }
  }

  /**
   * Process SMTP command
   */
  private processCommand(line: string): void {
    smtpLogger.debug(`Connection #${this.id} command: ${line}`);

    // Handle DATA content
    if (this.state === SmtpState.DATA) {
      this.handleDataContent(line);
      return;
    }

    // Parse command
    const spaceIndex = line.indexOf(' ');
    const command = spaceIndex === -1 ? line.toUpperCase() : line.substring(0, spaceIndex).toUpperCase();
    const args = spaceIndex === -1 ? '' : line.substring(spaceIndex + 1).trim();

    switch (command) {
      case 'EHLO':
      case 'HELO':
        this.handleHelo(command, args);
        break;
      case 'MAIL':
        this.handleMailFrom(args);
        break;
      case 'RCPT':
        this.handleRcptTo(args);
        break;
      case 'DATA':
        this.handleDataCommand();
        break;
      case 'RSET':
        this.handleRset();
        break;
      case 'VRFY':
        this.handleVrfy();
        break;
      case 'EXPN':
        this.handleExpn();
        break;
      case 'HELP':
        this.handleHelp();
        break;
      case 'NOOP':
        this.handleNoop();
        break;
      case 'QUIT':
        this.handleQuit();
        break;
      case 'AUTH':
        this.handleAuth(args);
        break;
      case 'STARTTLS':
        this.handleStartTls();
        break;
      default:
        this.sendResponse(500, '5.5.2 Command not recognized');
    }
  }

  /**
   * Send greeting
   */
  public sendGreeting(): void {
    this.sendResponse(220, `${config.DOMAIN} ESMTP TPT Email Provider`);
  }

  /**
   * Handle HELO/EHLO command
   */
  private handleHelo(command: string, host: string): void {
    if (!host) {
      this.sendResponse(501, '5.5.4 Syntax: EHLO hostname');
      return;
    }

    this.state = SmtpState.HELO;
    this.resetTransaction();

    if (command === 'EHLO') {
      // Extended SMTP - send capabilities
      const capabilities = [
        `${config.DOMAIN}`,
        'SIZE ' + config.limits.maxMessageSize,
        '8BITMIME',
        'PIPELINING',
        'ENHANCEDSTATUSCODES',
      ];

      if (this.allowStartTls && !this.isTls) {
        capabilities.push('STARTTLS');
      }

      if (this.isTls || this.authenticated) {
        capabilities.push('AUTH PLAIN LOGIN');
      }

      this.sendMultilineResponse(250, capabilities);
    } else {
      // Regular SMTP
      this.sendResponse(250, `${config.DOMAIN} Hello ${host}`);
    }

    smtpLogger.debug(`Connection #${this.id} HELO from ${host}`);
  }

  /**
   * Handle MAIL FROM command
   */
  private handleMailFrom(args: string): void {
    if (this.state < SmtpState.HELO) {
      this.sendResponse(503, '5.5.1 Send HELO/EHLO first');
      return;
    }

    // Parse MAIL FROM:<address>
    const match = args.match(/^FROM:\s*<([^>]*)>/i);
    if (!match) {
      this.sendResponse(501, '5.5.4 Syntax: MAIL FROM:<address>');
      return;
    }

    const from = match[1];
    
    // Validate from address
    if (from && !this.isValidEmail(from)) {
      this.sendResponse(501, '5.1.8 Invalid sender address');
      return;
    }

    // Check size parameter
    const sizeMatch = args.match(/SIZE=(\d+)/i);
    if (sizeMatch) {
      const size = parseInt(sizeMatch[1], 10);
      if (size > config.limits.maxMessageSize) {
        this.sendResponse(552, '5.3.4 Message size exceeds fixed limit');
        return;
      }
    }

    this.transaction = {
      from: from || '',
      to: [],
      data: '',
      size: 0,
    };

    this.state = SmtpState.MAIL;
    this.sendResponse(250, '2.1.0 Ok');

    smtpLogger.debug(`Connection #${this.id} MAIL FROM: ${from}`);
  }

  /**
   * Handle RCPT TO command
   */
  private handleRcptTo(args: string): void {
    if (this.state < SmtpState.MAIL) {
      this.sendResponse(503, '5.5.1 Need MAIL FROM first');
      return;
    }

    // Parse RCPT TO:<address>
    const match = args.match(/^TO:\s*<([^>]*)>/i);
    if (!match) {
      this.sendResponse(501, '5.5.4 Syntax: RCPT TO:<address>');
      return;
    }

    const to = match[1];

    // Validate to address
    if (!this.isValidEmail(to)) {
      this.sendResponse(501, '5.1.3 Invalid recipient address');
      return;
    }

    // Check recipient limit
    if (this.transaction!.to.length >= config.limits.maxRecipients) {
      this.sendResponse(452, '4.5.3 Too many recipients');
      return;
    }

    // Check if recipient is local or relay allowed
    if (!this.isLocalDomain(to) && !this.authenticated) {
      this.sendResponse(550, '5.7.1 Relaying denied');
      return;
    }

    this.transaction!.to.push(to);
    this.state = SmtpState.RCPT;

    this.sendResponse(250, '2.1.5 Ok');

    smtpLogger.debug(`Connection #${this.id} RCPT TO: ${to}`);
  }

  /**
   * Handle DATA command
   */
  private handleDataCommand(): void {
    if (this.state < SmtpState.RCPT) {
      this.sendResponse(503, '5.5.1 Need RCPT TO first');
      return;
    }

    this.state = SmtpState.DATA;
    this.sendResponse(354, 'Start mail input; end with <CRLF>.<CRLF>');
  }

  /**
   * Handle DATA content
   */
  private handleDataContent(line: string): void {
    // Check for end of data
    if (line === '.') {
      this.processMessage();
      return;
    }

    // Remove leading dot if escaped
    const data = line.startsWith('..') ? line.substring(1) : line;
    
    this.transaction!.data += data + '\r\n';
    this.transaction!.size += data.length + 2;

    // Check message size
    if (this.transaction!.size > config.limits.maxMessageSize) {
      this.sendResponse(552, '5.3.4 Message size exceeds fixed limit');
      this.resetTransaction();
      this.state = SmtpState.HELO;
      return;
    }
  }

  /**
   * Process complete message
   */
  private async processMessage(): Promise<void> {
    const from = this.transaction!.from;
    const to = this.transaction!.to;
    const data = this.transaction!.data;
    const messageId = this.generateQueueId();

    smtpLogger.info(`Connection #${this.id} received message from ${from} to ${to.join(', ')}`);

    try {
      if (isRedisAvailable()) {
        // Queue message for async processing
        await inboundQueue.add('process-email', {
          from,
          to,
          rawContent: data,
          receivedAt: new Date().toISOString(),
          remoteIp: this.socket.remoteAddress || 'unknown',
          messageId,
        });

        this.sendResponse(250, `2.0.0 Ok: queued as ${messageId}`);
        smtpLogger.info(`Message ${messageId} queued for processing`);
      } else {
        // Process synchronously (no Redis)
        const jobData = {
          from,
          to,
          rawContent: data,
          receivedAt: new Date().toISOString(),
          remoteIp: this.socket.remoteAddress || 'unknown',
          messageId,
        };

        // Create a mock job object
        const mockJob = {
          id: messageId,
          data: jobData,
          attemptsMade: 0,
        } as Job;

        await processInboundEmail(mockJob);

        this.sendResponse(250, `2.0.0 Ok: delivered as ${messageId}`);
        smtpLogger.info(`Message ${messageId} processed synchronously`);
      }
    } catch (error) {
      smtpLogger.error(`Failed to process message: ${error}`);
      this.sendResponse(451, '4.3.0 Unable to process message');
    }
    
    this.resetTransaction();
    this.state = SmtpState.HELO;
  }



  /**
   * Handle RSET command
   */
  private handleRset(): void {
    this.resetTransaction();
    this.state = SmtpState.HELO;
    this.sendResponse(250, '2.0.0 Ok');
  }

  /**
   * Handle VRFY command
   */
  private handleVrfy(): void {
    // Disable VRFY for security
    this.sendResponse(252, '2.1.5 Cannot VRFY user, but will accept message');
  }

  /**
   * Handle EXPN command
   */
  private handleExpn(): void {
    // Disable EXPN for security
    this.sendResponse(550, '5.1.0 Access denied');
  }

  /**
   * Handle HELP command
   */
  private handleHelp(): void {
    this.sendResponse(214, 'See RFC 5321');
  }

  /**
   * Handle NOOP command
   */
  private handleNoop(): void {
    this.sendResponse(250, '2.0.0 Ok');
  }

  /**
   * Handle QUIT command
   */
  private handleQuit(): void {
    this.sendResponse(221, '2.0.0 Bye');
    this.close();
  }

  /**
   * Close connection
   */
  public close(): void {
    this.socket.end();
    this.emit('close');
  }

  /**
   * Handle AUTH command
   */
  private handleAuth(args: string): void {
    if (!this.isTls) {
      this.sendResponse(538, '5.7.11 Encryption required for requested authentication mechanism');
      return;
    }

    const parts = args.split(' ');
    const mechanism = parts[0].toUpperCase();

    if (mechanism === 'PLAIN') {
      this.handleAuthPlain(parts[1]);
    } else if (mechanism === 'LOGIN') {
      this.handleAuthLogin();
    } else {
      this.sendResponse(504, '5.5.4 Unrecognized authentication type');
    }
  }

  /**
   * Handle AUTH PLAIN
   */
  private handleAuthPlain(credentials: string | undefined): void {
    if (!credentials) {
      this.sendResponse(334, '');
      return;
    }

    try {
      // Decode base64 credentials
      const decoded = Buffer.from(credentials, 'base64').toString('utf8');
      const parts = decoded.split('\0');
      
      // Format: \0username\0password or username\0username\0password
      const username = parts[parts.length - 2];
      // const password = parts[parts.length - 1]; // Not used yet

      // TODO: Validate credentials against database
      // For now, accept any
      this.authenticated = true;
      
      smtpLogger.info(`Connection #${this.id} authenticated as ${username}`);
      this.sendResponse(235, '2.7.0 Authentication successful');
    } catch (err) {
      this.sendResponse(535, '5.7.8 Authentication credentials invalid');
    }
  }

  /**
   * Handle AUTH LOGIN
   */
  private handleAuthLogin(): void {
    // TODO: Implement LOGIN mechanism with prompts
    this.sendResponse(504, '5.5.4 Unrecognized authentication type');
  }

  /**
   * Handle STARTTLS command
   */
  private handleStartTls(): void {
    if (!this.allowStartTls || this.isTls) {
      this.sendResponse(502, '5.5.1 Command not implemented');
      return;
    }

    this.sendResponse(220, '2.0.0 Ready to start TLS');

    // Upgrade to TLS
    // TODO: Implement TLS upgrade
  }

  /**
   * Send single-line response
   */
  private sendResponse(code: number, message: string): void {
    this.socket.write(`${code} ${message}\r\n`);
  }

  /**
   * Send multi-line response
   */
  private sendMultilineResponse(code: number, lines: string[]): void {
    for (let i = 0; i < lines.length; i++) {
      const isLast = i === lines.length - 1;
      const prefix = isLast ? `${code} ` : `${code}-`;
      this.socket.write(`${prefix}${lines[i]}\r\n`);
    }
  }

  /**
   * Reset transaction
   */
  private resetTransaction(): void {
    this.transaction = null;
  }

  /**
   * Validate email address
   */
  private isValidEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }

  /**
   * Check if domain is local
   */
  private isLocalDomain(email: string): boolean {
    const domain = email.split('@')[1];
    return domain === config.PRIMARY_DOMAIN || domain === config.DOMAIN;
  }

  /**
   * Generate queue ID
   */
  private generateQueueId(): string {
    return Date.now().toString(36) + Math.random().toString(36).substring(2);
  }
}

// SMTP states
enum SmtpState {
  CONNECTED,
  HELO,
  MAIL,
  RCPT,
  DATA,
}

// SMTP transaction
interface SmtpTransaction {
  from: string;
  to: string[];
  data: string;
  size: number;
}

// Export singleton instance
export const smtpServer = new SmtpServer();
