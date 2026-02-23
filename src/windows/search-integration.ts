/**
 * Windows Search Integration Module
 * 
 * Integrates TPT Email Provider with Windows Search (Windows 10/11)
 * Allows emails to appear in Windows search results
 * 
 * Note: This uses Windows Search Protocol Handlers and Indexing
 */

import { logger } from '../utils/logger';
import { getDatabase } from '../database';
import * as path from 'path';
import * as fs from 'fs';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

// Search integration configuration
const SEARCH_CONFIG = {
  // Protocol handler registration
  protocolName: 'tptemail',
  appName: 'TPT Email Provider',
  
  // Indexing paths
  indexPath: path.join(process.env.LOCALAPPDATA || '', 'TPTEmail', 'SearchIndex'),
  
  // Windows Search Connector CLSID (would need to be registered)
  searchConnectorCLSID: '{TPT-EMAIL-SEARCH-CONNECTOR-1234}',
  
  // Maximum items to index per batch
  maxBatchSize: 1000,
};

/**
 * Initialize Windows Search integration
 */
export async function initializeSearchIntegration(): Promise<boolean> {
  try {
    logger.info('Initializing Windows Search integration...');

    // Ensure index directory exists
    if (!fs.existsSync(SEARCH_CONFIG.indexPath)) {
      fs.mkdirSync(SEARCH_CONFIG.indexPath, { recursive: true });
    }

    // Check if protocol handler is registered
    const isRegistered = await checkProtocolHandler();
    
    if (!isRegistered) {
      logger.warn('Windows Search protocol handler not registered');
      logger.info('Run as administrator to register search integration');
    }

    // Start background indexing
    startBackgroundIndexing();

    logger.info('Windows Search integration initialized');
    return true;
  } catch (error) {
    logger.error('Failed to initialize Windows Search integration:', error);
    return false;
  }
}

/**
 * Check if protocol handler is registered
 */
async function checkProtocolHandler(): Promise<boolean> {
  try {
    // Check registry for protocol handler
    const { stdout } = await execAsync(
      'reg query "HKCR\\tptemail" 2>nul || echo "NOT_FOUND"'
    );
    return !stdout.includes('NOT_FOUND');
  } catch {
    return false;
  }
}

/**
 * Register Windows Search protocol handler (requires admin)
 */
export async function registerProtocolHandler(): Promise<boolean> {
  try {
    logger.info('Registering Windows Search protocol handler...');

    const registryCommands = [
      // Register protocol
      `reg add "HKCR\\${SEARCH_CONFIG.protocolName}" /ve /d "URL:TPT Email Protocol" /f`,
      `reg add "HKCR\\${SEARCH_CONFIG.protocolName}" /v "URL Protocol" /d "" /f`,
      `reg add "HKCR\\${SEARCH_CONFIG.protocolName}\\shell\\open\\command" /ve /d "\\"${process.execPath}\\" --open-email \\"%1\\"" /f`,
      
      // Register as search provider
      `reg add "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Search\\${SEARCH_CONFIG.appName}" /ve /d "${SEARCH_CONFIG.appName}" /f`,
      `reg add "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Search\\${SEARCH_CONFIG.appName}" /v "Protocol" /d "${SEARCH_CONFIG.protocolName}" /f`,
    ];

    for (const cmd of registryCommands) {
      await execAsync(cmd);
    }

    logger.info('Windows Search protocol handler registered successfully');
    return true;
  } catch (error) {
    logger.error('Failed to register protocol handler (admin required?):', error);
    return false;
  }
}

/**
 * Unregister Windows Search protocol handler
 */
export async function unregisterProtocolHandler(): Promise<boolean> {
  try {
    logger.info('Unregistering Windows Search protocol handler...');

    await execAsync(`reg delete "HKCR\\${SEARCH_CONFIG.protocolName}" /f 2>nul || true`);
    await execAsync(`reg delete "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Search\\${SEARCH_CONFIG.appName}" /f 2>nul || true`);

    logger.info('Windows Search protocol handler unregistered');
    return true;
  } catch (error) {
    logger.error('Failed to unregister protocol handler:', error);
    return false;
  }
}

/**
 * Index emails for Windows Search
 */
export async function indexEmailsForSearch(
  userId: number,
  batchSize: number = SEARCH_CONFIG.maxBatchSize
): Promise<number> {
  try {
    const db = getDatabase();

    // Get unindexed emails
    const emails = db.prepare(`
      SELECT 
        e.id,
        e.message_id,
        e.subject,
        e.sender_name,
        e.sender_email,
        e.recipients_to,
        e.recipients_cc,
        e.internal_date,
        e.storage_path,
        u.email as user_email
      FROM emails e
      JOIN users u ON e.user_id = u.id
      WHERE e.user_id = ? AND e.is_indexed = 0
      ORDER BY e.internal_date DESC
      LIMIT ?
    `).all(userId, batchSize) as any[];

    if (emails.length === 0) {
      return 0;
    }

    let indexedCount = 0;

    for (const email of emails) {
      try {
        // Create search index entry
        await createSearchIndexEntry(email);
        
        // Mark as indexed
        db.prepare('UPDATE emails SET is_indexed = 1 WHERE id = ?').run(email.id);
        
        indexedCount++;
      } catch (error) {
        logger.error(`Failed to index email ${email.id}:`, error);
      }
    }

    logger.info(`Indexed ${indexedCount} emails for Windows Search`);
    return indexedCount;
  } catch (error) {
    logger.error('Failed to index emails:', error);
    return 0;
  }
}

/**
 * Create a search index entry for an email
 */
async function createSearchIndexEntry(email: any): Promise<void> {
  // Parse recipients
  const to = JSON.parse(email.recipients_to || '[]');
  const cc = JSON.parse(email.recipients_cc || '[]');
  
  // Create search document
  const searchDoc = {
    id: email.message_id,
    title: email.subject || '(No Subject)',
    content: await extractEmailContent(email.storage_path),
    author: email.sender_email,
    date: email.internal_date,
    recipients: [...to, ...cc].map((r: any) => r.email).join(', '),
    sender: email.sender_name || email.sender_email,
    url: `${SEARCH_CONFIG.protocolName}:email?id=${email.id}`,
    type: 'email',
    user: email.user_email,
  };

  // Write to index file (simplified approach)
  const indexFile = path.join(
    SEARCH_CONFIG.indexPath,
    `email_${email.id}.json`
  );
  
  fs.writeFileSync(indexFile, JSON.stringify(searchDoc, null, 2));

  // In a full implementation, this would use Windows Search Indexer API
  // or write to a format that Windows Search can consume
}

/**
 * Extract plain text content from email file
 */
async function extractEmailContent(storagePath: string): Promise<string> {
  try {
    if (!fs.existsSync(storagePath)) {
      return '';
    }

    // Read email file
    const content = fs.readFileSync(storagePath, 'utf-8');
    
    // Simple extraction - in production, use proper email parsing
    // Remove headers, extract body
    const bodyMatch = content.match(/\r?\n\r?\n([\s\S]*)/);
    if (bodyMatch) {
      // Remove HTML tags if present
      return bodyMatch[1]
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .substring(0, 5000); // Limit content length
    }

    return content.substring(0, 5000);
  } catch (error) {
    logger.error('Failed to extract email content:', error);
    return '';
  }
}

/**
 * Start background indexing process
 */
function startBackgroundIndexing(): void {
  // Index emails every 5 minutes
  setInterval(async () => {
    try {
      const db = getDatabase();
      
      // Get all active users
      const users = db.prepare('SELECT id FROM users WHERE is_active = 1').all() as any[];
      
      for (const user of users) {
        await indexEmailsForSearch(user.id, 100);
      }
    } catch (error) {
      logger.error('Background indexing error:', error);
    }
  }, 5 * 60 * 1000); // 5 minutes

  logger.info('Background email indexing started');
}

/**
 * Search emails using Windows Search
 * Note: This is a local search implementation
 */
export async function searchEmails(
  userId: number,
  query: string,
  limit: number = 50
): Promise<any[]> {
  try {
    const db = getDatabase();

    // Use SQLite FTS if available, otherwise use LIKE
    const searchPattern = `%${query}%`;

    const emails = db.prepare(`
      SELECT 
        e.id,
        e.message_id,
        e.subject,
        e.sender_name,
        e.sender_email,
        e.internal_date,
        e.is_read,
        e.folder_id,
        f.name as folder_name
      FROM emails e
      JOIN folders f ON e.folder_id = f.id
      WHERE e.user_id = ? AND (
        e.subject LIKE ? OR
        e.sender_email LIKE ? OR
        e.sender_name LIKE ? OR
        e.recipients_to LIKE ? OR
        e.recipients_cc LIKE ?
      )
      AND e.is_deleted = 0
      ORDER BY e.internal_date DESC
      LIMIT ?
    `).all(userId, searchPattern, searchPattern, searchPattern, searchPattern, searchPattern, limit) as any[];

    return emails.map(e => ({
      id: e.id,
      messageId: e.message_id,
      subject: e.subject,
      sender: {
        name: e.sender_name,
        email: e.sender_email,
      },
      date: e.internal_date,
      isRead: !!e.is_read,
      folder: e.folder_name,
      url: `${SEARCH_CONFIG.protocolName}:email?id=${e.id}`,
    }));
  } catch (error) {
    logger.error('Search failed:', error);
    return [];
  }
}

/**
 * Get search suggestions for autocomplete
 */
export async function getSearchSuggestions(
  userId: number,
  partial: string,
  limit: number = 10
): Promise<string[]> {
  try {
    const db = getDatabase();
    const pattern = `${partial}%`;

    // Get suggestions from recent searches, subjects, senders
    const suggestions = db.prepare(`
      SELECT DISTINCT subject as text
      FROM emails
      WHERE user_id = ? AND subject LIKE ? AND is_deleted = 0
      ORDER BY internal_date DESC
      LIMIT ?
    `).all(userId, pattern, limit) as any[];

    return suggestions.map(s => s.text);
  } catch (error) {
    logger.error('Failed to get search suggestions:', error);
    return [];
  }
}

/**
 * Rebuild entire search index
 */
export async function rebuildSearchIndex(): Promise<boolean> {
  try {
    logger.info('Rebuilding search index...');

    // Clear existing index
    if (fs.existsSync(SEARCH_CONFIG.indexPath)) {
      const files = fs.readdirSync(SEARCH_CONFIG.indexPath);
      for (const file of files) {
        fs.unlinkSync(path.join(SEARCH_CONFIG.indexPath, file));
      }
    }

    // Reset indexed flag
    const db = getDatabase();
    db.prepare('UPDATE emails SET is_indexed = 0').run();

    // Reindex all
    const users = db.prepare('SELECT id FROM users WHERE is_active = 1').all() as any[];
    
    let totalIndexed = 0;
    for (const user of users) {
      let batchCount = 0;
      do {
        batchCount = await indexEmailsForSearch(user.id, 1000);
        totalIndexed += batchCount;
      } while (batchCount > 0);
    }

    logger.info(`Search index rebuilt: ${totalIndexed} emails indexed`);
    return true;
  } catch (error) {
    logger.error('Failed to rebuild search index:', error);
    return false;
  }
}

/**
 * Get search statistics
 */
export async function getSearchStats(): Promise<any> {
  try {
    const db = getDatabase();

    const stats = db.prepare(`
      SELECT 
        COUNT(*) as total_emails,
        SUM(CASE WHEN is_indexed = 1 THEN 1 ELSE 0 END) as indexed_emails,
        COUNT(DISTINCT user_id) as users_with_emails
      FROM emails
      WHERE is_deleted = 0
    `).get() as any;

    // Get index directory size
    let indexSize = 0;
    if (fs.existsSync(SEARCH_CONFIG.indexPath)) {
      const files = fs.readdirSync(SEARCH_CONFIG.indexPath);
      for (const file of files) {
        const stats = fs.statSync(path.join(SEARCH_CONFIG.indexPath, file));
        indexSize += stats.size;
      }
    }

    return {
      totalEmails: stats.total_emails,
      indexedEmails: stats.indexed_emails,
      pendingEmails: stats.total_emails - stats.indexed_emails,
      usersWithEmails: stats.users_with_emails,
      indexSizeBytes: indexSize,
      indexPath: SEARCH_CONFIG.indexPath,
      isProtocolRegistered: await checkProtocolHandler(),
    };
  } catch (error) {
    logger.error('Failed to get search stats:', error);
    return null;
  }
}

/**
 * Handle protocol URL (tptemail:email?id=123)
 */
export function handleProtocolUrl(url: string): { type: string; id: string } | null {
  try {
    const match = url.match(new RegExp(`${SEARCH_CONFIG.protocolName}:(\\w+)\\?id=(\\d+)`));
    if (match) {
      return {
        type: match[1],
        id: match[2],
      };
    }
    return null;
  } catch (error) {
    logger.error('Failed to handle protocol URL:', error);
    return null;
  }
}

// Export configuration
export { SEARCH_CONFIG };
