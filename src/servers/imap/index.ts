import * as net from 'net';
import * as tls from 'tls';
import * as fs from 'fs';
import { EventEmitter } from 'events';
import { config } from '../../config';
import { logger, imapLogger } from '../../utils/logger';

// IMAP Server implementation from scratch (RFC 3501)
export class ImapServer extends EventEmitter {
  private server: net.Server | null = null;
  private tlsServer: tls.Server | null = null;
  private connections: Map<string, ImapConnection> = new Map();
  private connectionId = 0;

  constructor() {
    super();
  }

  /**
   * Start the IMAP server
   */
  public async start(): Promise<void> {
    // Start plain IMAP server (port 143)
    await this.startPlainServer();
    
    // Start IMAPS server (port 993)
    await this.startImapsServer();

    logger.info('✓ All IMAP servers started');
    imapLogger.info('IMAP servers listening on ports 143, 993');
  }

  /**
   * Start plain IMAP server (port 143) with STARTTLS support
   */
  private startPlainServer(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => {
        this.handleConnection(socket, false);
      });

      this.server.listen(config.IMAP_PORT, config.HOST, () => {
        imapLogger.info(`Plain IMAP server listening on ${config.HOST}:${config.IMAP_PORT}`);
        resolve();
      });

      this.server.on('error', (err) => {
        imapLogger.error(`Failed to start plain IMAP server: ${err.message}`);
        reject(err);
      });
    });
  }

  /**
   * Start IMAPS server (port 993)
   */
  private startImapsServer(): Promise<void> {
    return new Promise((resolve, reject) => {
      // Check if TLS certificates exist
      if (!fs.existsSync(config.paths.tlsKey) || !fs.existsSync(config.paths.tlsCert)) {
        imapLogger.warn('TLS certificates not found, skipping IMAPS server');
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

      this.tlsServer.listen(config.IMAPS_PORT, config.HOST, () => {
        imapLogger.info(`IMAPS server listening on ${config.HOST}:${config.IMAPS_PORT}`);

        resolve();
      });

      this.tlsServer.on('error', (err) => {
        imapLogger.error(`Failed to start IMAPS server: ${err.message}`);
        reject(err);
      });
    });
  }

  /**
   * Handle new connection
   */
  private handleConnection(socket: net.Socket, isTls: boolean): void {
    const id = ++this.connectionId;
    const remoteAddress = `${socket.remoteAddress}:${socket.remotePort}`;
    
    const connection = new ImapConnection(id, socket, isTls);
    this.connections.set(id.toString(), connection);

    imapLogger.info(`New IMAP connection #${id} from ${remoteAddress} ${isTls ? '(TLS)' : ''}`);

    connection.on('close', () => {
      this.connections.delete(id.toString());
      imapLogger.debug(`Connection #${id} closed`);
    });

    connection.on('error', (err) => {
      imapLogger.error(`Connection #${id} error: ${err.message}`);
      this.connections.delete(id.toString());
    });

    // Send greeting
    connection.sendGreeting();
  }

  /**
   * Stop the IMAP server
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

    logger.info('IMAP servers stopped');
  }
}

/**
 * IMAP Connection handler
 */
class ImapConnection extends EventEmitter {
  public id: number;
  public socket: net.Socket;
  public isTls: boolean;
  
  private state: ImapState = ImapState.NOT_AUTHENTICATED;
  private buffer = '';
  private tag = '';
  private command = '';
  private _authenticated = false;
  private _selectedMailbox: string | null = null;
  private _userId: number | null = null;


  constructor(id: number, socket: net.Socket, isTls: boolean) {
    super();
    this.id = id;
    this.socket = socket;
    this.isTls = isTls;

    this.setupSocket();
  }

  private setupSocket(): void {
    this.socket.setEncoding('utf8');
    this.socket.setTimeout(1800000); // 30 minute timeout (IMAP idle can be long)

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
      this.sendUntaggedResponse('BYE', 'IMAP4rev1 Server logging out (timeout)');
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
      this.sendTaggedResponse(this.tag || '*', 'BAD', 'Command line too long');
      this.buffer = '';
    }
  }

  /**
   * Process IMAP command
   */
  private processCommand(line: string): void {
    imapLogger.debug(`Connection #${this.id} command: ${line}`);

    // Parse tag and command
    const match = line.match(/^([a-zA-Z0-9]+)\s+(.+)$/);
    if (!match) {
      this.sendUntaggedResponse('BAD', 'Invalid command format');
      return;
    }

    this.tag = match[1];
    const rest = match[2];

    // Parse command and arguments
    const spaceIndex = rest.indexOf(' ');
    this.command = spaceIndex === -1 ? rest.toUpperCase() : rest.substring(0, spaceIndex).toUpperCase();
    const args = spaceIndex === -1 ? '' : rest.substring(spaceIndex + 1).trim();

    // Execute command
    this.executeCommand(this.command, args);
  }

  /**
   * Execute IMAP command
   */
  private executeCommand(command: string, args: string): void {
    switch (command) {
      case 'CAPABILITY':
        this.handleCapability();
        break;
      case 'NOOP':
        this.handleNoop();
        break;
      case 'LOGOUT':
        this.handleLogout();
        break;
      case 'LOGIN':
        this.handleLogin(args);
        break;
      case 'AUTHENTICATE':
        this.handleAuthenticate(args);
        break;
      case 'STARTTLS':
        this.handleStartTls();
        break;
      case 'SELECT':
        this.handleSelect(args);
        break;
      case 'EXAMINE':
        this.handleExamine(args);
        break;
      case 'LIST':
        this.handleList(args);
        break;
      case 'LSUB':
        this.handleLsub(args);
        break;
      case 'STATUS':
        this.handleStatus(args);
        break;
      case 'APPEND':
        this.handleAppend(args);
        break;
      case 'CHECK':
        this.handleCheck();
        break;
      case 'CLOSE':
        this.handleClose();
        break;
      case 'EXPUNGE':
        this.handleExpunge();
        break;
      case 'SEARCH':
        this.handleSearch(args);
        break;
      case 'FETCH':
        this.handleFetch(args);
        break;
      case 'STORE':
        this.handleStore(args);
        break;
      case 'COPY':
        this.handleCopy(args);
        break;
      case 'MOVE':
        this.handleMove(args);
        break;
      case 'UID':
        this.handleUid(args);
        break;
      case 'IDLE':
        this.handleIdle();
        break;
      case 'ENABLE':
        this.handleEnable(args);
        break;
      case 'ID':
        this.handleId(args);
        break;
      case 'NAMESPACE':
        this.handleNamespace();
        break;
      case 'GETQUOTAROOT':
        this.handleGetQuotaRoot(args);
        break;
      case 'GETQUOTA':
        this.handleGetQuota(args);
        break;
      case 'CREATE':
        this.handleCreate(args);
        break;
      case 'DELETE':
        this.handleDelete(args);
        break;
      case 'RENAME':
        this.handleRename(args);
        break;
      case 'SUBSCRIBE':
        this.handleSubscribe(args);
        break;
      case 'UNSUBSCRIBE':
        this.handleUnsubscribe(args);
        break;
      default:
        this.sendTaggedResponse(this.tag, 'BAD', `Unknown command: ${command}`);
    }
  }

  /**
   * Send greeting
   */
  public sendGreeting(): void {
    this.sendUntaggedResponse('OK', `[CAPABILITY ${this.getCapabilities().join(' ')}] IMAP4rev1 server ready`);
  }

  /**
   * Get server capabilities
   */
  private getCapabilities(): string[] {
    const caps = [
      'IMAP4rev1',
      'LITERAL+',
      'SASL-IR',
      'LOGIN-REFERRALS',
      'ID',
      'ENABLE',
    ];

    if (!this.isTls) {
      caps.push('STARTTLS');
    }

    if (this.state === ImapState.NOT_AUTHENTICATED) {
      caps.push('AUTH=PLAIN');
      caps.push('AUTH=LOGIN');
    }

    if (this.state === ImapState.AUTHENTICATED || this.state === ImapState.SELECTED) {
      caps.push('NAMESPACE');
      caps.push('QUOTA');
      caps.push('UIDPLUS');
      caps.push('IDLE');
    }

    return caps;
  }

  /**
   * Handle CAPABILITY command
   */
  private handleCapability(): void {
    this.sendUntaggedResponse('CAPABILITY', this.getCapabilities().join(' '));
    this.sendTaggedResponse(this.tag, 'OK', 'CAPABILITY completed');
  }

  /**
   * Handle NOOP command
   */
  private handleNoop(): void {
    // Send any pending updates
    this.sendPendingUpdates();
    this.sendTaggedResponse(this.tag, 'OK', 'NOOP completed');
  }

  /**
   * Handle LOGOUT command
   */
  private handleLogout(): void {
    this.sendUntaggedResponse('BYE', 'IMAP4rev1 Server logging out');
    this.sendTaggedResponse(this.tag, 'OK', 'LOGOUT completed');
    this.close();
  }

  /**
   * Handle LOGIN command
   */
  private handleLogin(args: string): void {
    if (this.state !== ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Already authenticated');
      return;
    }

    // Parse LOGIN username password
    const match = args.match(/^"([^"]+)"\s+"([^"]+)"$/) || args.match(/^(\S+)\s+(\S+)$/);
    if (!match) {
      this.sendTaggedResponse(this.tag, 'NO', 'Invalid LOGIN format');
      return;
    }

    const username = match[1];
    const _password = match[2];

    // TODO: Validate credentials against database
    // For now, accept any
    this._authenticated = true;
    this._userId = 1; // Placeholder
    this.state = ImapState.AUTHENTICATED;


    imapLogger.info(`Connection #${this.id} authenticated as ${username}`);
    this.sendTaggedResponse(this.tag, 'OK', '[CAPABILITY IMAP4rev1 NAMESPACE QUOTA UIDPLUS IDLE] LOGIN completed');
  }

  /**
   * Handle AUTHENTICATE command
   */
  private handleAuthenticate(args: string): void {
    if (this.state !== ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Already authenticated');
      return;
    }

    const parts = args.split(' ');
    const mechanism = parts[0].toUpperCase();

    if (mechanism === 'PLAIN') {
      this.handleAuthPlain(parts[1]);
    } else {
      this.sendTaggedResponse(this.tag, 'NO', `Unsupported authentication mechanism: ${mechanism}`);
    }
  }

  /**
   * Handle AUTH=PLAIN
   */
  private handleAuthPlain(initialResponse?: string): void {
    if (!initialResponse) {
      // Request credentials
      this.socket.write('+ \r\n');
      // Wait for next line with credentials
      return;
    }

    try {
      // Decode base64 credentials
      const decoded = Buffer.from(initialResponse, 'base64').toString('utf8');
      const parts = decoded.split('\0');
      
      // Format: \0username\0password or username\0username\0password
      const username = parts[parts.length - 2];
      // const password = parts[parts.length - 1];

      // TODO: Validate credentials
      this._authenticated = true;
      this._userId = 1;
      this.state = ImapState.AUTHENTICATED;


      imapLogger.info(`Connection #${this.id} authenticated as ${username} (SASL)`);
      this.sendTaggedResponse(this.tag, 'OK', '[CAPABILITY IMAP4rev1 NAMESPACE QUOTA UIDPLUS IDLE] AUTHENTICATE completed');
    } catch (err) {
      this.sendTaggedResponse(this.tag, 'NO', 'Authentication failed');
    }
  }

  /**
   * Handle STARTTLS command
   */
  private handleStartTls(): void {
    if (this.isTls) {
      this.sendTaggedResponse(this.tag, 'NO', 'Already using TLS');
      return;
    }

    this.sendTaggedResponse(this.tag, 'OK', 'Begin TLS negotiation now');
    // TODO: Implement TLS upgrade
  }

  /**
   * Handle SELECT command
   */
  private handleSelect(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    const mailbox = args.replace(/^"|"$/g, ''); // Remove quotes if present
    
    // TODO: Validate mailbox exists and get info
    this._selectedMailbox = mailbox;
    this.state = ImapState.SELECTED;


    // Send mailbox info (placeholder)
    this.sendUntaggedResponse('FLAGS', '(\\Answered \\Flagged \\Deleted \\Seen \\Draft)');
    this.sendUntaggedResponse('OK', '[PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)] Flags permitted');
    this.sendUntaggedResponse('1', 'EXISTS'); // Placeholder - 1 message exists
    this.sendUntaggedResponse('0', 'RECENT');
    this.sendUntaggedResponse('OK', '[UIDVALIDITY 1] UIDs valid');
    this.sendUntaggedResponse('OK', '[UIDNEXT 2] Predicted next UID');
    this.sendUntaggedResponse('OK', '[HIGHESTMODSEQ 1] Highest');

    imapLogger.info(`Connection #${this.id} selected mailbox: ${mailbox}`);
    this.sendTaggedResponse(this.tag, 'OK', '[READ-WRITE] SELECT completed');
  }

  /**
   * Handle EXAMINE command (read-only SELECT)
   */
  private handleExamine(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    const mailbox = args.replace(/^"|"$/g, '');
    this._selectedMailbox = mailbox;
    this.state = ImapState.SELECTED;


    // Same as SELECT but read-only
    this.sendUntaggedResponse('FLAGS', '(\\Answered \\Flagged \\Deleted \\Seen \\Draft)');
    this.sendUntaggedResponse('OK', '[PERMANENTFLAGS ()] No permanent flags permitted');
    this.sendUntaggedResponse('1', 'EXISTS');
    this.sendUntaggedResponse('0', 'RECENT');
    this.sendUntaggedResponse('OK', '[UIDVALIDITY 1] UIDs valid');
    this.sendUntaggedResponse('OK', '[UIDNEXT 2] Predicted next UID');
    this.sendUntaggedResponse('OK', '[HIGHESTMODSEQ 1] Highest');

    imapLogger.info(`Connection #${this.id} examined mailbox: ${mailbox}`);
    this.sendTaggedResponse(this.tag, 'OK', '[READ-ONLY] EXAMINE completed');
  }

  /**
   * Handle LIST command
   */
  private handleList(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    // Parse reference and mailbox pattern
    const match = args.match(/^"([^"]*)"\s+"([^"]*)"$/);
    if (!match) {
      this.sendTaggedResponse(this.tag, 'NO', 'Invalid LIST format');
      return;
    }

    const reference = match[1];
    const pattern = match[2];

    // TODO: Query database for mailboxes matching pattern
    // For now, return placeholder mailboxes
    if (pattern === '*' || pattern === '%') {
      this.sendUntaggedResponse('LIST', `(\\HasNoChildren) "/" "INBOX"`);
      this.sendUntaggedResponse('LIST', `(\\HasNoChildren \\Trash) "/" "Trash"`);
      this.sendUntaggedResponse('LIST', `(\\HasNoChildren \\Sent) "/" "Sent"`);
      this.sendUntaggedResponse('LIST', `(\\HasNoChildren \\Drafts) "/" "Drafts"`);
    }

    imapLogger.debug(`Connection #${this.id} LIST ${reference} ${pattern}`);
    this.sendTaggedResponse(this.tag, 'OK', 'LIST completed');
  }

  /**
   * Handle LSUB command (subscribed mailboxes)
   */
  private handleLsub(args: string): void {
    // Similar to LIST but only subscribed mailboxes
    this.handleList(args);
  }

  /**
   * Handle STATUS command
   */
  private handleStatus(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    // Parse mailbox and status items
    const match = args.match(/^"([^"]+)"\s+\(([^)]+)\)$/);
    if (!match) {
      this.sendTaggedResponse(this.tag, 'NO', 'Invalid STATUS format');
      return;
    }

    const mailbox = match[1];
    const items = match[2].split(' ');

    // TODO: Get real status from database
    const statusParts: string[] = [];
    for (const item of items) {
      switch (item.toUpperCase()) {
        case 'MESSAGES':
          statusParts.push('MESSAGES 1');
          break;
        case 'RECENT':
          statusParts.push('RECENT 0');
          break;
        case 'UIDNEXT':
          statusParts.push('UIDNEXT 2');
          break;
        case 'UIDVALIDITY':
          statusParts.push('UIDVALIDITY 1');
          break;
        case 'UNSEEN':
          statusParts.push('UNSEEN 0');
          break;
        case 'HIGHESTMODSEQ':
          statusParts.push('HIGHESTMODSEQ 1');
          break;
      }
    }

    this.sendUntaggedResponse('STATUS', `"${mailbox}" (${statusParts.join(' ')})`);
    this.sendTaggedResponse(this.tag, 'OK', 'STATUS completed');
  }

  /**
   * Handle APPEND command
   */
  private handleAppend(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    // Parse: APPEND mailbox (flags) (date) {size}
    // TODO: Implement APPEND
    this.sendTaggedResponse(this.tag, 'NO', 'APPEND not yet implemented');
  }

  /**
   * Handle CHECK command
   */
  private handleCheck(_args?: string): void {

    if (this.state !== ImapState.SELECTED) {
      this.sendTaggedResponse(this.tag, 'NO', 'No mailbox selected');
      return;
    }

    // CHECK is essentially a no-op that forces checkpoint
    this.sendTaggedResponse(this.tag, 'OK', 'CHECK completed');
  }

  /**
   * Handle CLOSE command
   */
  private handleClose(): void {
    if (this.state !== ImapState.SELECTED) {
      this.sendTaggedResponse(this.tag, 'NO', 'No mailbox selected');
      return;
    }

    // CLOSE deselects mailbox and expunges deleted messages
    this._selectedMailbox = null;
    this.state = ImapState.AUTHENTICATED;


    this.sendTaggedResponse(this.tag, 'OK', 'CLOSE completed');
  }

  /**
   * Handle EXPUNGE command
   */
  private handleExpunge(_args?: string): void {

    if (this.state !== ImapState.SELECTED) {
      this.sendTaggedResponse(this.tag, 'NO', 'No mailbox selected');
      return;
    }

    // TODO: Actually expunge deleted messages
    this.sendTaggedResponse(this.tag, 'OK', 'EXPUNGE completed');
  }

  /**
   * Handle SEARCH command
   */
  private handleSearch(_args: string): void {

    if (this.state !== ImapState.SELECTED) {
      this.sendTaggedResponse(this.tag, 'NO', 'No mailbox selected');
      return;
    }

    // TODO: Implement actual search
    // For now, return all messages
    this.sendUntaggedResponse('SEARCH', '1');
    this.sendTaggedResponse(this.tag, 'OK', 'SEARCH completed');
  }

  /**
   * Handle FETCH command
   */
  private handleFetch(_args: string): void {

    if (this.state !== ImapState.SELECTED) {
      this.sendTaggedResponse(this.tag, 'NO', 'No mailbox selected');
      return;
    }

    // Parse: FETCH sequence (items)
    // TODO: Implement actual FETCH
    this.sendTaggedResponse(this.tag, 'NO', 'FETCH not yet implemented');
  }

  /**
   * Handle STORE command
   */
  private handleStore(_args: string): void {

    if (this.state !== ImapState.SELECTED) {
      this.sendTaggedResponse(this.tag, 'NO', 'No mailbox selected');
      return;
    }

    // Parse: STORE sequence +FLAGS (flags)
    // TODO: Implement actual STORE
    this.sendTaggedResponse(this.tag, 'NO', 'STORE not yet implemented');
  }

  /**
   * Handle COPY command
   */
  private handleCopy(_args: string): void {

    if (this.state !== ImapState.SELECTED) {
      this.sendTaggedResponse(this.tag, 'NO', 'No mailbox selected');
      return;
    }

    // Parse: COPY sequence mailbox
    // TODO: Implement actual COPY
    this.sendTaggedResponse(this.tag, 'NO', 'COPY not yet implemented');
  }

  /**
   * Handle MOVE command
   */
  private handleMove(args: string): void {
    if (this.state !== ImapState.SELECTED) {
      this.sendTaggedResponse(this.tag, 'NO', 'No mailbox selected');
      return;
    }

    // Parse: MOVE sequence mailbox
    // TODO: Implement actual MOVE
    this.sendTaggedResponse(this.tag, 'NO', 'MOVE not yet implemented');
  }

  /**
   * Handle UID command (prefix for UID-specific versions)
   */
  private handleUid(args: string): void {
    if (this.state !== ImapState.SELECTED) {
      this.sendTaggedResponse(this.tag, 'NO', 'No mailbox selected');
      return;
    }

    // Parse subcommand
    const spaceIndex = args.indexOf(' ');
    const subCommand = spaceIndex === -1 ? args.toUpperCase() : args.substring(0, spaceIndex).toUpperCase();
    const subArgs = spaceIndex === -1 ? '' : args.substring(spaceIndex + 1);

    switch (subCommand) {
      case 'FETCH':
        this.handleFetch(subArgs); // TODO: Use UID instead of sequence
        break;
      case 'STORE':
        this.handleStore(subArgs);
        break;
      case 'COPY':
        this.handleCopy(subArgs);
        break;
      case 'MOVE':
        this.handleMove(subArgs);
        break;
      case 'SEARCH':
        this.handleSearch(subArgs);
        break;
      case 'EXPUNGE':
        this.handleExpunge();
        break;
      default:
        this.sendTaggedResponse(this.tag, 'BAD', `Unknown UID command: ${subCommand}`);
    }
  }

  /**
   * Handle IDLE command
   */
  private handleIdle(_args?: string): void {

    if (this.state !== ImapState.SELECTED) {
      this.sendTaggedResponse(this.tag, 'NO', 'No mailbox selected');
      return;
    }

    // TODO: Implement IDLE (push notifications)
    this.sendTaggedResponse(this.tag, 'NO', 'IDLE not yet implemented');
  }

  /**
   * Handle ENABLE command
   */
  private handleEnable(args: string): void {
    // Enable protocol extensions
    const capabilities = args.split(' ');
    
    const enabled: string[] = [];
    for (const cap of capabilities) {
      if (['CONDSTORE', 'QRESYNC'].includes(cap.toUpperCase())) {
        enabled.push(cap.toUpperCase());
      }
    }

    if (enabled.length > 0) {
      this.sendUntaggedResponse('ENABLED', enabled.join(' '));
    }

    this.sendTaggedResponse(this.tag, 'OK', 'ENABLE completed');
  }

  /**
   * Handle ID command (RFC 2971)
   */
  private handleId(args: string): void {
    // Parse client ID parameters
    // Send server ID
    this.sendUntaggedResponse('ID', '("name" "TPT Email Provider" "vendor" "TPT Solutions" "support-url" "https://tptsolutions.co.nz/support")');
    this.sendTaggedResponse(this.tag, 'OK', 'ID completed');
  }

  /**
   * Handle NAMESPACE command
   */
  private handleNamespace(): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    // Personal namespace only (no shared or other users)
    this.sendUntaggedResponse('NAMESPACE', `("" "/") NIL NIL`);
    this.sendTaggedResponse(this.tag, 'OK', 'NAMESPACE completed');
  }

  /**
   * Handle GETQUOTAROOT command
   */
  private handleGetQuotaRoot(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    const mailbox = args.replace(/^"|"$/g, '');
    
    // TODO: Get actual quota from database
    this.sendUntaggedResponse('QUOTAROOT', `"${mailbox}" ""`);
    this.sendUntaggedResponse('QUOTA', `"" (STORAGE 0 100000)`); // 100MB quota
    this.sendTaggedResponse(this.tag, 'OK', 'GETQUOTAROOT completed');
  }

  /**
   * Handle GETQUOTA command
   */
  private handleGetQuota(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    const quotaRoot = args.replace(/^"|"$/g, '');
    
    // TODO: Get actual quota from database
    this.sendUntaggedResponse('QUOTA', `"${quotaRoot}" (STORAGE 0 100000)`);
    this.sendTaggedResponse(this.tag, 'OK', 'GETQUOTA completed');
  }

  /**
   * Handle CREATE command
   */
  private handleCreate(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    const mailbox = args.replace(/^"|"$/g, '');
    
    // TODO: Create mailbox in database
    imapLogger.info(`Connection #${this.id} creating mailbox: ${mailbox}`);
    this.sendTaggedResponse(this.tag, 'OK', 'CREATE completed');
  }

  /**
   * Handle DELETE command
   */
  private handleDelete(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    const mailbox = args.replace(/^"|"$/g, '');
    
    // TODO: Delete mailbox from database
    imapLogger.info(`Connection #${this.id} deleting mailbox: ${mailbox}`);
    this.sendTaggedResponse(this.tag, 'OK', 'DELETE completed');
  }

  /**
   * Handle RENAME command
   */
  private handleRename(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    // Parse: RENAME oldmailbox newmailbox
    const match = args.match(/^"([^"]+)"\s+"([^"]+)"$/);
    if (!match) {
      this.sendTaggedResponse(this.tag, 'NO', 'Invalid RENAME format');
      return;
    }

    const oldName = match[1];
    const newName = match[2];

    // TODO: Rename mailbox in database
    imapLogger.info(`Connection #${this.id} renaming mailbox: ${oldName} -> ${newName}`);
    this.sendTaggedResponse(this.tag, 'OK', 'RENAME completed');
  }

  /**
   * Handle SUBSCRIBE command
   */
  private handleSubscribe(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    const mailbox = args.replace(/^"|"$/g, '');
    
    // TODO: Subscribe to mailbox
    imapLogger.info(`Connection #${this.id} subscribing to: ${mailbox}`);
    this.sendTaggedResponse(this.tag, 'OK', 'SUBSCRIBE completed');
  }

  /**
   * Handle UNSUBSCRIBE command
   */
  private handleUnsubscribe(args: string): void {
    if (this.state === ImapState.NOT_AUTHENTICATED) {
      this.sendTaggedResponse(this.tag, 'NO', 'Not authenticated');
      return;
    }

    const mailbox = args.replace(/^"|"$/g, '');
    
    // TODO: Unsubscribe from mailbox
    imapLogger.info(`Connection #${this.id} unsubscribing from: ${mailbox}`);
    this.sendTaggedResponse(this.tag, 'OK', 'UNSUBSCRIBE completed');
  }

  /**
   * Send pending updates (new messages, flag changes, etc.)
   */
  private sendPendingUpdates(): void {
    // TODO: Check for and send any pending updates
  }

  /**
   * Send untagged response
   */
  private sendUntaggedResponse(response: string, data?: string): void {
    if (data) {
      this.socket.write(`* ${response} ${data}\r\n`);
    } else {
      this.socket.write(`* ${response}\r\n`);
    }
  }

  /**
   * Send tagged response
   */
  private sendTaggedResponse(tag: string, status: string, message: string): void {
    this.socket.write(`${tag} ${status} ${message}\r\n`);
  }

  /**
   * Close connection
   */
  public close(): void {
    this.socket.end();
    this.emit('close');
  }
}

// IMAP states (RFC 3501)
enum ImapState {
  NOT_AUTHENTICATED,
  AUTHENTICATED,
  SELECTED,
  LOGOUT,
}

// Export singleton instance
export const imapServer = new ImapServer();
