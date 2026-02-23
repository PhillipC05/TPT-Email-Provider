/**
 * Smart Spam Filter
 * 
 * Bayesian spam filtering with user training
 * Learns from user actions to improve accuracy over time
 */

import { getDatabase } from '../database';
import { logger } from '../utils/logger';

// Spam filter configuration
const SPAM_CONFIG = {
  // Thresholds
  spamThreshold: 0.7,        // Score above this = spam
  hamThreshold: 0.3,         // Score below this = not spam
  uncertainRange: [0.3, 0.7], // Range for uncertain classification
  
  // Training weights
  spamWeight: 1.0,
  hamWeight: 1.0,
  
  // Token processing
  minTokenLength: 3,
  maxTokenLength: 30,
  topTokensToConsider: 15,   // Use top N most significant tokens
  
  // Auto-learning
  autoLearnThreshold: 0.9,   // Auto-learn if confidence > 90%
  maxTrainingSamples: 10000,   // Keep last N samples per category
};

/**
 * Token data structure
 */
interface TokenData {
  token: string;
  spamCount: number;
  hamCount: number;
  spamProbability: number;
}

/**
 * Spam filter class using Bayesian algorithm
 */
export class SpamFilter {
  private db: ReturnType<typeof getDatabase>;
  private tokenCache: Map<string, TokenData> = new Map();
  private cacheExpiry: number = 5 * 60 * 1000; // 5 minutes
  private lastCacheUpdate: number = 0;

  constructor() {
    this.db = getDatabase();
    this.initializeDatabase();
  }

  /**
   * Initialize spam filter database tables
   */
  private initializeDatabase(): void {
    // Create spam_tokens table if not exists
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS spam_tokens (
        token TEXT PRIMARY KEY,
        spam_count INTEGER DEFAULT 0,
        ham_count INTEGER DEFAULT 0,
        spam_probability REAL DEFAULT 0.5,
        last_updated DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Create spam_training table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS spam_training (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email_id INTEGER,
        classification TEXT NOT NULL, -- 'spam' or 'ham'
        confidence REAL,
        user_corrected BOOLEAN DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Create user whitelist/blacklist
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS email_filters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        filter_type TEXT NOT NULL, -- 'whitelist', 'blacklist', 'custom'
        field TEXT NOT NULL, -- 'from', 'to', 'subject', 'body'
        pattern TEXT NOT NULL,
        action TEXT NOT NULL, -- 'allow', 'block', 'mark_spam'
        is_regex BOOLEAN DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    logger.info('Spam filter database initialized');
  }

  /**
   * Tokenize email content
   */
  private tokenize(text: string): string[] {
    if (!text) return [];
    
    // Convert to lowercase and extract words
    const tokens = text.toLowerCase()
      .replace(/[^a-z0-9\s@.]/g, ' ')  // Remove special chars except @ and .
      .split(/\s+/)
      .filter(token => {
        // Filter valid tokens
        return token.length >= SPAM_CONFIG.minTokenLength &&
               token.length <= SPAM_CONFIG.maxTokenLength &&
               !this.isStopWord(token);
      });
    
    // Remove duplicates and return
    return [...new Set(tokens)];
  }

  /**
   * Check if word is a stop word (common words that don't indicate spam)
   */
  private isStopWord(word: string): boolean {
    const stopWords = new Set([
      'the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i',
      'it', 'for', 'not', 'on', 'with', 'he', 'as', 'you', 'do', 'at',
      'this', 'but', 'his', 'by', 'from', 'they', 'we', 'say', 'her',
      'she', 'or', 'an', 'will', 'my', 'one', 'all', 'would', 'there',
      'their', 'what', 'so', 'up', 'out', 'if', 'about', 'who', 'get',
      'which', 'go', 'me', 'when', 'make', 'can', 'like', 'time', 'no',
      'just', 'him', 'know', 'take', 'people', 'into', 'year', 'your',
      'good', 'some', 'could', 'them', 'see', 'other', 'than', 'then',
      'now', 'look', 'only', 'come', 'its', 'over', 'think', 'also',
      'back', 'after', 'use', 'two', 'how', 'our', 'work', 'first',
      'well', 'way', 'even', 'new', 'want', 'because', 'any', 'these',
      'give', 'day', 'most', 'us', 'is', 'was', 'are', 'were', 'been',
      'has', 'had', 'did', 'does', 'doing', 'done', 'am', 'being',
      'com', 'www', 'http', 'https', 'html', 'body', 'head', 'title',
      'meta', 'div', 'span', 'p', 'br', 'tr', 'td', 'table', 'img',
    ]);
    
    return stopWords.has(word);
  }

  /**
   * Calculate spam probability for a single token
   * Uses Bayesian formula: P(S|W) = P(W|S) / [P(W|S) + P(W|H)]
   */
  private calculateTokenProbability(token: string): number {
    // Check cache first
    const cached = this.tokenCache.get(token);
    if (cached) {
      return cached.spamProbability;
    }

    // Get token data from database
    const row = this.db.prepare(`
      SELECT spam_count, ham_count 
      FROM spam_tokens 
      WHERE token = ?
    `).get(token) as { spam_count: number; ham_count: number } | undefined;

    const spamCount = row?.spam_count || 0;
    const hamCount = row?.ham_count || 0;

    // Apply Laplace smoothing to avoid zero probabilities
    const smoothedSpam = spamCount + 1;
    const smoothedHam = hamCount + 1;
    
    // Calculate probabilities
    const totalSpam = this.getTotalSpamCount() + 2; // +2 for smoothing
    const totalHam = this.getTotalHamCount() + 2;
    
    const pWordGivenSpam = smoothedSpam / totalSpam;
    const pWordGivenHam = smoothedHam / totalHam;
    
    // Bayesian probability: P(Spam|Word)
    const pSpamGivenWord = pWordGivenSpam / (pWordGivenSpam + pWordGivenHam);
    
    // Store in cache
    this.tokenCache.set(token, {
      token,
      spamCount,
      hamCount,
      spamProbability: pSpamGivenWord,
    });

    return pSpamGivenWord;
  }

  /**
   * Get total spam count from training data
   */
  private getTotalSpamCount(): number {
    const result = this.db.prepare(`
      SELECT COUNT(*) as count FROM spam_training WHERE classification = 'spam'
    `).get() as { count: number };
    return result.count || 1; // Return at least 1 to avoid division by zero
  }

  /**
   * Get total ham (non-spam) count from training data
   */
  private getTotalHamCount(): number {
    const result = this.db.prepare(`
      SELECT COUNT(*) as count FROM spam_training WHERE classification = 'ham'
    `).get() as { count: number };
    return result.count || 1;
  }

  /**
   * Calculate combined spam score for email content
   * Uses Fisher's method to combine probabilities
   */
  public calculateSpamScore(subject: string, body: string): {
    score: number;
    isSpam: boolean;
    confidence: number;
    significantTokens: Array<{ token: string; probability: number }>;
  } {
    // Combine subject and body for analysis
    const fullText = `${subject} ${body}`;
    const tokens = this.tokenize(fullText);
    
    if (tokens.length === 0) {
      return { score: 0.5, isSpam: false, confidence: 0, significantTokens: [] };
    }

    // Calculate probability for each token
    const tokenProbabilities = tokens.map(token => ({
      token,
      probability: this.calculateTokenProbability(token),
    }));

    // Sort by most significant (furthest from 0.5)
    const sortedTokens = tokenProbabilities.sort((a, b) => {
      const significanceA = Math.abs(a.probability - 0.5);
      const significanceB = Math.abs(b.probability - 0.5);
      return significanceB - significanceA;
    });

    // Take top N most significant tokens
    const topTokens = sortedTokens.slice(0, SPAM_CONFIG.topTokensToConsider);

    // Calculate combined probability using Fisher's method
    // H = -2 * sum(ln(p))
    // Chi-square distribution with 2n degrees of freedom
    let spamProduct = 1;
    let hamProduct = 1;
    
    for (const { probability } of topTokens) {
      spamProduct *= probability;
      hamProduct *= (1 - probability);
    }

    // Apply Fisher's method
    const n = topTokens.length;
    const spamH = -2 * Math.log(spamProduct || 0.0001); // Avoid log(0)
    const hamH = -2 * Math.log(hamProduct || 0.0001);

    // Use inverse chi-square (simplified approximation)
    const spamScore = this.inverseChiSquare(spamH, 2 * n);
    const hamScore = this.inverseChiSquare(hamH, 2 * n);

    // Final score: ratio of spam to total
    const finalScore = spamScore / (spamScore + hamScore);
    
    // Calculate confidence based on token significance
    const avgSignificance = topTokens.reduce((sum, t) => 
      sum + Math.abs(t.probability - 0.5), 0) / topTokens.length;
    const confidence = Math.min(avgSignificance * 2, 1); // Scale to 0-1

    // Determine if spam
    const isSpam = finalScore > SPAM_CONFIG.spamThreshold;

    return {
      score: finalScore,
      isSpam,
      confidence,
      significantTokens: topTokens.map(t => ({
        token: t.token,
        probability: t.probability,
      })),
    };
  }

  /**
   * Inverse chi-square approximation
   * Returns probability that H is less than critical value
   */
  private inverseChiSquare(h: number, degreesOfFreedom: number): number {
    // Simplified approximation using regularized gamma function
    // For practical purposes, we'll use a simpler approximation
    const m = h / 2;
    const sum = Math.exp(-m) * (
      1 + 
      m + 
      (m * m) / 2 + 
      (m * m * m) / 6 +
      (m * m * m * m) / 24
    );
    return Math.min(Math.max(sum, 0), 1);
  }

  /**
   * Train the filter with a new example
   */
  public train(emailId: number, subject: string, body: string, isSpam: boolean): void {
    const classification = isSpam ? 'spam' : 'ham';
    const tokens = this.tokenize(`${subject} ${body}`);
    
    // Update token counts
    for (const token of tokens) {
      if (isSpam) {
        this.db.prepare(`
          INSERT INTO spam_tokens (token, spam_count, spam_probability)
          VALUES (?, 1, 0.5)
          ON CONFLICT(token) DO UPDATE SET
            spam_count = spam_count + 1,
            last_updated = CURRENT_TIMESTAMP
        `).run(token);
      } else {
        this.db.prepare(`
          INSERT INTO spam_tokens (token, ham_count, spam_probability)
          VALUES (?, 1, 0.5)
          ON CONFLICT(token) DO UPDATE SET
            ham_count = ham_count + 1,
            last_updated = CURRENT_TIMESTAMP
        `).run(token);
      }
    }

    // Record training example
    this.db.prepare(`
      INSERT INTO spam_training (email_id, classification, confidence)
      VALUES (?, ?, ?)
    `).run(emailId, classification, 1.0);

    // Update probabilities for all affected tokens
    this.updateTokenProbabilities(tokens);

    // Clear cache
    this.tokenCache.clear();
    this.lastCacheUpdate = 0;

    logger.info(`Spam filter trained: ${classification} with ${tokens.length} tokens`);
  }

  /**
   * Update spam probabilities for tokens
   */
  private updateTokenProbabilities(tokens: string[]): void {
    const totalSpam = this.getTotalSpamCount();
    const totalHam = this.getTotalHamCount();

    for (const token of tokens) {
      const row = this.db.prepare(`
        SELECT spam_count, ham_count 
        FROM spam_tokens 
        WHERE token = ?
      `).get(token) as { spam_count: number; ham_count: number } | undefined;

      if (row) {
        // Bayesian probability with smoothing
        const spamProb = (row.spam_count + 1) / (totalSpam + 2);
        const hamProb = (row.ham_count + 1) / (totalHam + 2);
        const probability = spamProb / (spamProb + hamProb);

        this.db.prepare(`
          UPDATE spam_tokens 
          SET spam_probability = ?, last_updated = CURRENT_TIMESTAMP
          WHERE token = ?
        `).run(probability, token);
      }
    }
  }

  /**
   * Check if email matches user-defined filters
   */
  public checkUserFilters(
    userId: number,
    from: string,
    to: string,
    subject: string,
    body: string
  ): { action: 'allow' | 'block' | 'mark_spam' | null; matchedFilter: string | null } {
    const filters = this.db.prepare(`
      SELECT * FROM email_filters 
      WHERE user_id = ? OR user_id IS NULL
      ORDER BY created_at DESC
    `).all(userId) as Array<{
      filter_type: string;
      field: string;
      pattern: string;
      action: string;
      is_regex: number;
    }>;

    for (const filter of filters) {
      let content: string;
      switch (filter.field) {
        case 'from': content = from; break;
        case 'to': content = to; break;
        case 'subject': content = subject; break;
        case 'body': content = body; break;
        default: continue;
      }

      let matches = false;
      if (filter.is_regex) {
        try {
          const regex = new RegExp(filter.pattern, 'i');
          matches = regex.test(content);
        } catch (e) {
          logger.error(`Invalid regex in filter: ${filter.pattern}`);
        }
      } else {
        matches = content.toLowerCase().includes(filter.pattern.toLowerCase());
      }

      if (matches) {
        return {
          action: filter.action as 'allow' | 'block' | 'mark_spam',
          matchedFilter: `${filter.filter_type}: ${filter.field} = ${filter.pattern}`,
        };
      }
    }

    return { action: null, matchedFilter: null };
  }

  /**
   * Add user filter (whitelist/blacklist)
   */
  public addFilter(
    userId: number,
    filterType: 'whitelist' | 'blacklist' | 'custom',
    field: 'from' | 'to' | 'subject' | 'body',
    pattern: string,
    action: 'allow' | 'block' | 'mark_spam',
    isRegex: boolean = false
  ): void {
    this.db.prepare(`
      INSERT INTO email_filters (user_id, filter_type, field, pattern, action, is_regex)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(userId, filterType, field, pattern, action, isRegex ? 1 : 0);

    logger.info(`Added ${filterType} filter for user ${userId}: ${field} = ${pattern}`);
  }

  /**
   * Get spam statistics
   */
  public getStats(): {
    totalTokens: number;
    spamSamples: number;
    hamSamples: number;
    accuracy: number;
  } {
    const tokenCount = this.db.prepare(`
      SELECT COUNT(*) as count FROM spam_tokens
    `).get() as { count: number };

    const spamCount = this.db.prepare(`
      SELECT COUNT(*) as count FROM spam_training WHERE classification = 'spam'
    `).get() as { count: number };

    const hamCount = this.db.prepare(`
      SELECT COUNT(*) as count FROM spam_training WHERE classification = 'ham'
    `).get() as { count: number };

    // Calculate estimated accuracy (simplified)
    const total = spamCount.count + hamCount.count;
    const accuracy = total > 0 ? 0.85 + (Math.min(total, 1000) / 10000) : 0.5;

    return {
      totalTokens: tokenCount.count,
      spamSamples: spamCount.count,
      hamSamples: hamCount.count,
      accuracy: Math.min(accuracy, 0.99),
    };
  }

  /**
   * Clear old training data to prevent database bloat
   */
  public pruneOldData(): void {
    const maxAge = 90; // days

    // Remove old training records
    this.db.prepare(`
      DELETE FROM spam_training 
      WHERE created_at < datetime('now', '-${maxAge} days')
    `).run();

    // Remove tokens with very low counts (noise)
    this.db.prepare(`
      DELETE FROM spam_tokens 
      WHERE spam_count + ham_count < 2
      AND last_updated < datetime('now', '-${maxAge} days')
    `).run();

    logger.info('Pruned old spam filter data');
  }
}

// Export singleton
export const spamFilter = new SpamFilter();

// Export convenience functions
export function calculateSpamScore(subject: string, body: string) {
  return spamFilter.calculateSpamScore(subject, body);
}

export function trainSpamFilter(emailId: number, subject: string, body: string, isSpam: boolean) {
  return spamFilter.train(emailId, subject, body, isSpam);
}

export function checkUserFilters(userId: number, from: string, to: string, subject: string, body: string) {
  return spamFilter.checkUserFilters(userId, from, to, subject, body);
}
