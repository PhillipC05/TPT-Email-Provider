import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { config } from '../config';
import { logger, dbLogger } from '../utils/logger';

export let db: Database.Database | null = null;


/**
 * Initialize database connection and create tables
 */
export function initializeDatabase(): Database.Database {
  try {
    // Ensure data directory exists
    const dataDir = path.dirname(config.paths.db);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
      logger.info(`Created data directory: ${dataDir}`);
    }

    // Open database connection
    db = new Database(config.paths.db);
    dbLogger.info('Database connection established');

    // Enable WAL mode for better concurrency
    db.pragma('journal_mode = WAL');
    
    // Enable foreign keys
    db.pragma('foreign_keys = ON');
    
    // Set busy timeout
    db.pragma('busy_timeout = 5000');

    // Run schema migrations
    runMigrations();

    return db;
  } catch (error) {
    logger.error('Failed to initialize database:', error);
    throw error;
  }
}

/**
 * Run database migrations from schema file
 */
function runMigrations(): void {
  try {
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schema = fs.readFileSync(schemaPath, 'utf-8');
    
    // Split schema into individual statements
    const statements = schema
      .split(';')
      .map(s => s.trim())
      .filter(s => s.length > 0);

    // Execute each statement
    for (const statement of statements) {
      try {
        db!.exec(statement + ';');
      } catch (error) {
        // Ignore "already exists" errors
        if (!(error as Error).message.includes('already exists')) {
          throw error;
        }
      }
    }

    dbLogger.info('Database migrations completed');
  } catch (error) {
    logger.error('Failed to run migrations:', error);
    throw error;
  }
}

/**
 * Get database instance
 */
export function getDatabase(): Database.Database {
  if (!db) {
    throw new Error('Database not initialized. Call initializeDatabase() first.');
  }
  return db;
}

/**
 * Close database connection
 */
export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
    dbLogger.info('Database connection closed');
  }
}

/**
 * Backup database
 */
export function backupDatabase(): string {
  try {
    const backupDir = config.paths.dbBackup;
    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupDir, `backup-${timestamp}.db`);
    
    // better-sqlite3 backup method takes a destination file path
    getDatabase().backup(backupPath);

    dbLogger.info(`Database backed up to: ${backupPath}`);
    return backupPath;
  } catch (error) {
    logger.error('Failed to backup database:', error);
    throw error;
  }
}


/**
 * Run a prepared query with parameters
 */
export function query<T = unknown>(sql: string, params: unknown[] = []): T[] {
  const stmt = getDatabase().prepare(sql);
  return stmt.all(...params) as T[];
}

/**
 * Run a prepared query for a single result
 */
export function queryOne<T = unknown>(sql: string, params: unknown[] = []): T | undefined {
  const stmt = getDatabase().prepare(sql);
  return stmt.get(...params) as T | undefined;
}

/**
 * Execute an INSERT/UPDATE/DELETE statement
 */
export function execute(sql: string, params: unknown[] = []): Database.RunResult {
  const stmt = getDatabase().prepare(sql);
  return stmt.run(...params);
}

/**
 * Execute within a transaction
 */
export function transaction<T>(fn: () => T): T {
  const db = getDatabase();
  const begin = db.prepare('BEGIN');
  const commit = db.prepare('COMMIT');
  const rollback = db.prepare('ROLLBACK');

  try {
    begin.run();
    const result = fn();
    commit.run();
    return result;
  } catch (error) {
    rollback.run();
    throw error;
  }
}

// Type definitions for database tables
export interface User {
  id: number;
  email: string;
  password_hash: string;
  full_name: string | null;
  is_active: boolean;
  is_admin: boolean;
  quota_bytes: number;
  used_bytes: number;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface Domain {
  id: number;
  domain_name: string;
  user_id: number | null;
  is_verified: boolean;
  verification_token: string | null;
  spf_record: string | null;
  dkim_selector: string;
  dkim_public_key: string | null;
  dmarc_policy: string;
  created_at: string;
  verified_at: string | null;
}

export interface Folder {
  id: number;
  user_id: number;
  name: string;
  parent_id: number | null;
  uid_validity: number;
  uid_next: number;
  message_count: number;
  unseen_count: number;
  recent_count: number;
  flags: string;
  created_at: string;
}

export interface Email {
  id: number;
  message_id: string;
  user_id: number;
  folder_id: number;
  uid: number;
  subject: string | null;
  sender_name: string | null;
  sender_email: string;
  reply_to: string | null;
  recipients_to: string;
  recipients_cc: string | null;
  recipients_bcc: string | null;
  size_bytes: number;
  internal_date: string;
  flags: string;
  is_read: boolean;
  is_answered: boolean;
  is_flagged: boolean;
  is_deleted: boolean;
  is_draft: boolean;
  is_recent: boolean;
  is_spam: boolean;
  spam_score: number;
  has_attachments: boolean;
  attachment_count: number;
  body_structure: string | null;
  headers: string | null;
  storage_path: string;
  created_at: string;
}

export interface OutboundQueue {
  id: number;
  message_id: string;
  user_id: number;
  from_email: string;
  to_email: string;
  subject: string | null;
  body_path: string;
  priority: number;
  status: 'pending' | 'processing' | 'sent' | 'failed' | 'bounced';
  retry_count: number;
  max_retries: number;
  next_retry_at: string | null;
  error_message: string | null;
  remote_mta: string | null;
  created_at: string;
  updated_at: string;
  sent_at: string | null;
}

export interface InboundQueue {
  id: number;
  message_id: string;
  sender: string;
  recipient: string;
  subject: string | null;
  raw_path: string;
  status: 'pending' | 'processing' | 'delivered' | 'failed';
  error_message: string | null;
  created_at: string;
  processed_at: string | null;
}

export interface ApiKey {
  id: number;
  user_id: number;
  key_hash: string;
  name: string | null;
  permissions: string;
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
  expires_at: string | null;
}

export interface Webhook {
  id: number;
  user_id: number;
  url: string;
  secret: string | null;
  events: string;
  is_active: boolean;
  last_triggered_at: string | null;
  failure_count: number;
  created_at: string;
}

export interface Template {
  id: number;
  user_id: number;
  name: string;
  subject: string | null;
  html_body: string | null;
  text_body: string | null;
  variables: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}
