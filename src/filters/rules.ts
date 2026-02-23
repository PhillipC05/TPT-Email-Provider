/**
 * Email Rules & Automation Engine
 * 
 * Provides automated email processing based on user-defined rules
 * Supports: filtering, forwarding, auto-reply, labeling, deletion
 */

import { getDatabase } from '../database';
import { logger } from '../utils/logger';
// Note: SMTP client send function - implement or import from actual SMTP client
const sendEmail = async (options: any) => {
  // Placeholder - should be implemented with actual SMTP sending logic
  logger.info(`Sending email via SMTP: ${JSON.stringify(options)}`);
  return { messageId: `msg-${Date.now()}` };
};

import * as path from 'path';
import * as fs from 'fs';

// Rule action types
type RuleAction = 
  | 'move_to_folder'
  | 'copy_to_folder'
  | 'mark_as_read'
  | 'mark_as_important'
  | 'delete'
  | 'forward'
  | 'auto_reply'
  | 'label'
  | 'notify'
  | 'webhook';

// Rule condition operators
type ConditionOperator = 
  | 'equals'
  | 'contains'
  | 'starts_with'
  | 'ends_with'
  | 'matches'
  | 'exists'
  | 'not_equals'
  | 'not_contains';

/**
 * Email rule interface
 */
interface EmailRule {
  id: number;
  userId: number;
  name: string;
  isActive: boolean;
  priority: number; // 1-100, higher = processed first
  conditions: RuleCondition[];
  actions: RuleActionConfig[];
  stopProcessing: boolean; // Stop further rules if this matches
  createdAt: string;
}

/**
 * Rule condition
 */
interface RuleCondition {
  field: 'from' | 'to' | 'cc' | 'subject' | 'body' | 'attachments' | 'size' | 'date' | 'header';
  operator: ConditionOperator;
  value: string;
  headerName?: string; // For 'header' field
}

/**
 * Rule action configuration
 */
interface RuleActionConfig {
  type: RuleAction;
  // Action-specific parameters
  folderId?: number; // For move/copy
  forwardTo?: string; // For forward
  replyTemplate?: string; // For auto_reply
  label?: string; // For label
  webhookUrl?: string; // For webhook
  notifyMessage?: string; // For notify
}

/**
 * Processed email result
 */
interface ProcessedEmail {
  emailId: number;
  matchedRules: number[];
  actionsApplied: string[];
  movedToFolder?: number;
  forwarded?: boolean;
  autoReplied?: boolean;
  deleted?: boolean;
}

/**
 * Rules engine class
 */
export class RulesEngine {
  private db: ReturnType<typeof getDatabase>;

  constructor() {
    this.db = getDatabase();
    this.initializeDatabase();
  }

  /**
   * Initialize rules database tables
   */
  private initializeDatabase(): void {
    // Create email_rules table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS email_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        is_active BOOLEAN DEFAULT 1,
        priority INTEGER DEFAULT 50,
        conditions TEXT NOT NULL, -- JSON array
        actions TEXT NOT NULL, -- JSON array
        stop_processing BOOLEAN DEFAULT 0,
        match_count INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // Create rule_executions log
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rule_executions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        rule_id INTEGER NOT NULL,
        email_id INTEGER NOT NULL,
        executed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        success BOOLEAN DEFAULT 1,
        error_message TEXT,
        FOREIGN KEY (rule_id) REFERENCES email_rules(id) ON DELETE CASCADE,
        FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE CASCADE
      )
    `);

    logger.info('Rules engine database initialized');
  }

  /**
   * Process an email through all active rules
   */
  public async processEmail(emailId: number, userId: number): Promise<ProcessedEmail> {
    const result: ProcessedEmail = {
      emailId,
      matchedRules: [],
      actionsApplied: [],
    };

    // Get email details
    const email = this.getEmailDetails(emailId);
    if (!email) {
      logger.warn(`Email not found for rule processing: ${emailId}`);
      return result;
    }

    // Get active rules for user, ordered by priority
    const rules = this.getActiveRules(userId);

    for (const rule of rules) {
      try {
        const matches = this.evaluateConditions(email, rule.conditions);

        if (matches) {
          logger.info(`Rule ${rule.id} matched for email ${emailId}`);
          result.matchedRules.push(rule.id);

          // Execute actions
          for (const action of rule.actions) {
            const success = await this.executeAction(email, action, userId);
            if (success) {
              result.actionsApplied.push(action.type);
              
              // Track specific actions
              if (action.type === 'move_to_folder') {
                result.movedToFolder = action.folderId;
              } else if (action.type === 'forward') {
                result.forwarded = true;
              } else if (action.type === 'auto_reply') {
                result.autoReplied = true;
              } else if (action.type === 'delete') {
                result.deleted = true;
              }
            }
          }

          // Update match count
          this.db.prepare(`
            UPDATE email_rules SET match_count = match_count + 1 WHERE id = ?
          `).run(rule.id);

          // Log execution
          this.db.prepare(`
            INSERT INTO rule_executions (rule_id, email_id, success)
            VALUES (?, ?, 1)
          `).run(rule.id, emailId);

          // Stop processing if configured
          if (rule.stopProcessing) {
            logger.info(`Stopping rule processing for email ${emailId} (rule ${rule.id})`);
            break;
          }
        }
      } catch (error: any) {
        logger.error(`Error processing rule ${rule.id} for email ${emailId}`, error);
        
        // Log failed execution
        this.db.prepare(`
          INSERT INTO rule_executions (rule_id, email_id, success, error_message)
          VALUES (?, ?, 0, ?)
        `).run(rule.id, emailId, error.message);
      }
    }

    return result;
  }

  /**
   * Get email details for rule evaluation
   */
  private getEmailDetails(emailId: number): any | null {
    const email = this.db.prepare(`
      SELECT e.*, f.name as folder_name,
        (SELECT COUNT(*) FROM attachments WHERE email_id = e.id) as attachment_count
      FROM emails e
      JOIN folders f ON e.folder_id = f.id
      WHERE e.id = ?
    `).get(emailId) as any | undefined;

    if (!email) return null;

    // Parse JSON fields
    email.recipients_to = JSON.parse(email.recipients_to || '[]');
    email.recipients_cc = JSON.parse(email.recipients_cc || '[]');
    email.recipients_bcc = JSON.parse(email.recipients_bcc || '[]');
    email.headers = JSON.parse(email.headers || '{}');

    return email;
  }

  /**
   * Get active rules for a user
   */
  private getActiveRules(userId: number): EmailRule[] {
    const rows = this.db.prepare(`
      SELECT id, user_id, name, is_active, priority, conditions, actions, 
             stop_processing, created_at
      FROM email_rules
      WHERE user_id = ? AND is_active = 1
      ORDER BY priority DESC, created_at ASC
    `).all(userId) as any[];

    return rows.map(row => ({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      isActive: !!row.is_active,
      priority: row.priority,
      conditions: JSON.parse(row.conditions),
      actions: JSON.parse(row.actions),
      stopProcessing: !!row.stop_processing,
      createdAt: row.created_at,
    }));
  }

  /**
   * Evaluate if email matches all conditions
   */
  private evaluateConditions(email: any, conditions: RuleCondition[]): boolean {
    return conditions.every(condition => this.evaluateCondition(email, condition));
  }

  /**
   * Evaluate a single condition
   */
  private evaluateCondition(email: any, condition: RuleCondition): boolean {
    let fieldValue: any;

    // Get field value
    switch (condition.field) {
      case 'from':
        fieldValue = email.sender_email;
        break;
      case 'to':
        fieldValue = email.recipients_to.join(', ');
        break;
      case 'cc':
        fieldValue = email.recipients_cc.join(', ');
        break;
      case 'subject':
        fieldValue = email.subject || '';
        break;
      case 'body':
        // Read body from storage if needed
        fieldValue = this.getEmailBody(email) || '';
        break;
      case 'attachments':
        fieldValue = email.attachment_count.toString();
        break;
      case 'size':
        fieldValue = email.size_bytes?.toString() || '0';
        break;
      case 'date':
        fieldValue = email.internal_date;
        break;
      case 'header':
        fieldValue = email.headers[condition.headerName || ''] || '';
        break;
      default:
        return false;
    }

    // Evaluate operator
    return this.evaluateOperator(fieldValue, condition.operator, condition.value);
  }

  /**
   * Get email body from storage
   */
  private getEmailBody(email: any): string | null {
    if (email.storage_path && fs.existsSync(email.storage_path)) {
      try {
        return fs.readFileSync(email.storage_path, 'utf-8');
      } catch (e) {
        return null;
      }
    }
    return null;
  }

  /**
   * Evaluate operator against value
   */
  private evaluateOperator(fieldValue: string, operator: ConditionOperator, compareValue: string): boolean {
    const fv = fieldValue.toLowerCase();
    const cv = compareValue.toLowerCase();

    switch (operator) {
      case 'equals':
        return fv === cv;
      case 'contains':
        return fv.includes(cv);
      case 'starts_with':
        return fv.startsWith(cv);
      case 'ends_with':
        return fv.endsWith(cv);
      case 'matches':
        try {
          const regex = new RegExp(compareValue, 'i');
          return regex.test(fieldValue);
        } catch (e) {
          return false;
        }
      case 'exists':
        return fieldValue.length > 0;
      case 'not_equals':
        return fv !== cv;
      case 'not_contains':
        return !fv.includes(cv);
      default:
        return false;
    }
  }

  /**
   * Execute a rule action
   */
  private async executeAction(email: any, action: RuleActionConfig, userId: number): Promise<boolean> {
    try {
      switch (action.type) {
        case 'move_to_folder':
          return this.moveToFolder(email.id, action.folderId!);
        
        case 'copy_to_folder':
          return this.copyToFolder(email.id, action.folderId!);
        
        case 'mark_as_read':
          return this.markAsRead(email.id);
        
        case 'mark_as_important':
          return this.markAsImportant(email.id);
        
        case 'delete':
          return this.deleteEmail(email.id);
        
        case 'forward':
          return await this.forwardEmail(email, action.forwardTo!, userId);
        
        case 'auto_reply':
          return await this.sendAutoReply(email, action.replyTemplate!, userId);
        
        case 'label':
          return this.addLabel(email.id, action.label!);
        
        case 'notify':
          // Notification would be implemented via WebSocket or push
          logger.info(`Notification for email ${email.id}: ${action.notifyMessage}`);
          return true;
        
        case 'webhook':
          return await this.callWebhook(email, action.webhookUrl!);
        
        default:
          logger.warn(`Unknown action type: ${action.type}`);
          return false;
      }
    } catch (error: any) {
      logger.error(`Failed to execute action ${action.type}`, error);
      return false;
    }
  }

  /**
   * Move email to folder
   */
  private moveToFolder(emailId: number, folderId: number): boolean {
    this.db.prepare(`
      UPDATE emails SET folder_id = ? WHERE id = ?
    `).run(folderId, emailId);
    
    logger.info(`Email ${emailId} moved to folder ${folderId}`);
    return true;
  }

  /**
   * Copy email to folder (creates duplicate)
   */
  private copyToFolder(emailId: number, folderId: number): boolean {
    // Get email data
    const email = this.db.prepare(`SELECT * FROM emails WHERE id = ?`).get(emailId) as any;
    if (!email) return false;

    // Generate new UID for folder
    const folder = this.db.prepare(`SELECT uid_next FROM folders WHERE id = ?`).get(folderId) as any;
    const newUid = folder?.uid_next || 1;

    // Insert copy
    this.db.prepare(`
      INSERT INTO emails (
        message_id, user_id, folder_id, uid, subject, sender_name, sender_email,
        reply_to, recipients_to, recipients_cc, recipients_bcc, size_bytes,
        internal_date, flags, is_read, is_answered, is_flagged, is_deleted,
        is_draft, is_recent, is_spam, spam_score, has_attachments, attachment_count,
        body_structure, headers, storage_path
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `${email.message_id}-copy-${Date.now()}`,
      email.user_id,
      folderId,
      newUid,
      email.subject,
      email.sender_name,
      email.sender_email,
      email.reply_to,
      email.recipients_to,
      email.recipients_cc,
      email.recipients_bcc,
      email.size_bytes,
      email.internal_date,
      email.flags,
      email.is_read,
      email.is_answered,
      email.is_flagged,
      email.is_deleted,
      email.is_draft,
      email.is_recent,
      email.is_spam,
      email.spam_score,
      email.has_attachments,
      email.attachment_count,
      email.body_structure,
      email.headers,
      email.storage_path
    );

    // Update folder UID
    this.db.prepare(`UPDATE folders SET uid_next = uid_next + 1 WHERE id = ?`).run(folderId);

    logger.info(`Email ${emailId} copied to folder ${folderId}`);
    return true;
  }

  /**
   * Mark email as read
   */
  private markAsRead(emailId: number): boolean {
    this.db.prepare(`UPDATE emails SET is_read = 1 WHERE id = ?`).run(emailId);
    return true;
  }

  /**
   * Mark email as important/flagged
   */
  private markAsImportant(emailId: number): boolean {
    this.db.prepare(`UPDATE emails SET is_flagged = 1 WHERE id = ?`).run(emailId);
    return true;
  }

  /**
   * Delete email (soft delete)
   */
  private deleteEmail(emailId: number): boolean {
    this.db.prepare(`UPDATE emails SET is_deleted = 1, folder_id = (
      SELECT id FROM folders WHERE name = 'Trash' AND user_id = (
        SELECT user_id FROM emails WHERE id = ?
      )
    ) WHERE id = ?`).run(emailId, emailId);
    
    logger.info(`Email ${emailId} deleted (moved to trash)`);
    return true;
  }

  /**
   * Forward email to another address
   */
  private async forwardEmail(email: any, forwardTo: string, userId: number): Promise<boolean> {
    try {
      // Get user details
      const user = this.db.prepare(`SELECT email FROM users WHERE id = ?`).get(userId) as any;
      if (!user) return false;

      // Build forwarded message
      const forwardSubject = `Fwd: ${email.subject}`;
      const forwardBody = `
---------- Forwarded message ----------
From: ${email.sender_name} <${email.sender_email}>
Date: ${email.internal_date}
Subject: ${email.subject}
To: ${email.recipients_to.join(', ')}

${this.getEmailBody(email) || '[No body]'}`;

      // Send via SMTP client
      await sendEmail({
        from: user.email,
        to: forwardTo,
        subject: forwardSubject,
        text: forwardBody,
      });

      logger.info(`Email ${email.id} forwarded to ${forwardTo}`);
      return true;
    } catch (error: any) {
      logger.error(`Failed to forward email ${email.id}`, error);
      return false;
    }
  }

  /**
   * Send auto-reply
   */
  private async sendAutoReply(email: any, template: string, userId: number): Promise<boolean> {
    try {
      // Get user details
      const user = this.db.prepare(`SELECT email, full_name FROM users WHERE id = ?`).get(userId) as any;
      if (!user) return false;

      // Check if we should send auto-reply (avoid loops)
      if (email.headers['auto-submitted'] || email.headers['x-auto-reply']) {
        logger.info(`Skipping auto-reply for email ${email.id} (already auto-generated)`);
        return false;
      }

      // Process template
      const replySubject = `Re: ${email.subject}`;
      const replyBody = template
        .replace(/{{sender_name}}/g, email.sender_name || 'there')
        .replace(/{{subject}}/g, email.subject || 'your email')
        .replace(/{{date}}/g, new Date().toLocaleDateString());

      // Send auto-reply
      await sendEmail({
        from: user.email,
        to: email.sender_email,
        subject: replySubject,
        text: replyBody,
        headers: {
          'Auto-Submitted': 'auto-replied',
          'X-Auto-Reply': 'true',
          'In-Reply-To': email.message_id,
          'References': email.message_id,
        },
      });

      logger.info(`Auto-reply sent for email ${email.id} to ${email.sender_email}`);
      return true;
    } catch (error: any) {
      logger.error(`Failed to send auto-reply for email ${email.id}`, error);
      return false;
    }
  }

  /**
   * Add label to email (stored in flags)
   */
  private addLabel(emailId: number, label: string): boolean {
    const email = this.db.prepare(`SELECT flags FROM emails WHERE id = ?`).get(emailId) as any;
    if (!email) return false;

    const flags = JSON.parse(email.flags || '[]');
    if (!flags.includes(label)) {
      flags.push(label);
      this.db.prepare(`UPDATE emails SET flags = ? WHERE id = ?`)
        .run(JSON.stringify(flags), emailId);
    }

    return true;
  }

  /**
   * Call webhook URL
   */
  private async callWebhook(email: any, webhookUrl: string): Promise<boolean> {
    try {
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'email_received',
          email: {
            id: email.id,
            messageId: email.message_id,
            subject: email.subject,
            from: email.sender_email,
            to: email.recipients_to,
            date: email.internal_date,
          },
        }),
      });

      return response.ok;
    } catch (error: any) {
      logger.error(`Webhook call failed: ${webhookUrl}`, error);
      return false;
    }
  }

  /**
   * Create a new rule
   */
  public createRule(
    userId: number,
    name: string,
    conditions: RuleCondition[],
    actions: RuleActionConfig[],
    options: {
      priority?: number;
      stopProcessing?: boolean;
    } = {}
  ): number {
    const result = this.db.prepare(`
      INSERT INTO email_rules (
        user_id, name, conditions, actions, priority, stop_processing
      ) VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      name,
      JSON.stringify(conditions),
      JSON.stringify(actions),
      options.priority || 50,
      options.stopProcessing ? 1 : 0
    );

    logger.info(`Rule created: ${name} for user ${userId}`);
    return result.lastInsertRowid as number;
  }

  /**
   * Get all rules for a user
   */
  public getRules(userId: number): EmailRule[] {
    const rows = this.db.prepare(`
      SELECT id, user_id, name, is_active, priority, conditions, actions,
             stop_processing, match_count, created_at
      FROM email_rules
      WHERE user_id = ?
      ORDER BY priority DESC, created_at ASC
    `).all(userId) as any[];

    return rows.map(row => ({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      isActive: !!row.is_active,
      priority: row.priority,
      conditions: JSON.parse(row.conditions),
      actions: JSON.parse(row.actions),
      stopProcessing: !!row.stop_processing,
      createdAt: row.created_at,
    }));
  }

  /**
   * Update a rule
   */
  public updateRule(
    ruleId: number,
    userId: number,
    updates: Partial<{
      name: string;
      isActive: boolean;
      priority: number;
      conditions: RuleCondition[];
      actions: RuleActionConfig[];
      stopProcessing: boolean;
    }>
  ): boolean {
    const sets: string[] = [];
    const values: any[] = [];

    if (updates.name !== undefined) {
      sets.push('name = ?');
      values.push(updates.name);
    }
    if (updates.isActive !== undefined) {
      sets.push('is_active = ?');
      values.push(updates.isActive ? 1 : 0);
    }
    if (updates.priority !== undefined) {
      sets.push('priority = ?');
      values.push(updates.priority);
    }
    if (updates.conditions !== undefined) {
      sets.push('conditions = ?');
      values.push(JSON.stringify(updates.conditions));
    }
    if (updates.actions !== undefined) {
      sets.push('actions = ?');
      values.push(JSON.stringify(updates.actions));
    }
    if (updates.stopProcessing !== undefined) {
      sets.push('stop_processing = ?');
      values.push(updates.stopProcessing ? 1 : 0);
    }

    if (sets.length === 0) return false;

    sets.push('updated_at = datetime("now")');
    values.push(ruleId, userId);

    const result = this.db.prepare(`
      UPDATE email_rules SET ${sets.join(', ')} WHERE id = ? AND user_id = ?
    `).run(...values);

    return result.changes > 0;
  }

  /**
   * Delete a rule
   */
  public deleteRule(ruleId: number, userId: number): boolean {
    const result = this.db.prepare(`
      DELETE FROM email_rules WHERE id = ? AND user_id = ?
    `).run(ruleId, userId);

    return result.changes > 0;
  }

  /**
   * Get rule execution statistics
   */
  public getRuleStats(ruleId: number): {
    totalExecutions: number;
    successfulExecutions: number;
    failedExecutions: number;
    lastExecution: string | null;
  } {
    const stats = this.db.prepare(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) as successful,
        SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) as failed,
        MAX(executed_at) as last_execution
      FROM rule_executions
      WHERE rule_id = ?
    `).get(ruleId) as any;

    return {
      totalExecutions: stats?.total || 0,
      successfulExecutions: stats?.successful || 0,
      failedExecutions: stats?.failed || 0,
      lastExecution: stats?.last_execution || null,
    };
  }
}

// Export singleton
export const rulesEngine = new RulesEngine();

// Export convenience functions
export function processEmailWithRules(emailId: number, userId: number) {
  return rulesEngine.processEmail(emailId, userId);
}

export function createRule(
  userId: number,
  name: string,
  conditions: RuleCondition[],
  actions: RuleActionConfig[],
  options?: Parameters<RulesEngine['createRule']>[4]
) {
  return rulesEngine.createRule(userId, name, conditions, actions, options);
}

export function getRules(userId: number) {
  return rulesEngine.getRules(userId);
}

export function updateRule(
  ruleId: number,
  userId: number,
  updates: Parameters<RulesEngine['updateRule']>[2]
) {
  return rulesEngine.updateRule(ruleId, userId, updates);
}

export function deleteRule(ruleId: number, userId: number) {
  return rulesEngine.deleteRule(ruleId, userId);
}
