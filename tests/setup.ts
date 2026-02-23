/**
 * Jest Test Setup
 */

import { config } from '../src/config';
import { getDatabase } from '../src/database';

// Set test environment
process.env.NODE_ENV = 'test';
process.env.PORT = '3001'; // Use different port for tests
process.env.SMTP_PORT = '2525';
process.env.IMAP_PORT = '1143';
process.env.DB_PATH = ':memory:'; // In-memory SQLite for tests

// Global test timeout
jest.setTimeout(30000);

// Setup before all tests
beforeAll(async () => {
  // Initialize test database
  const db = getDatabase();
  
  // Clear any existing data
  db.exec(`
    DELETE FROM users;
    DELETE FROM domains;
    DELETE FROM emails;
    DELETE FROM folders;
    DELETE FROM api_keys;
    DELETE FROM webhooks;
    DELETE FROM templates;
  `);
});

// Cleanup after all tests
afterAll(async () => {
  // Close database connection
  const db = getDatabase();
  // Note: better-sqlite3 doesn't require explicit close for :memory:
});

// Reset state before each test
beforeEach(() => {
  // Reset mocks
  jest.clearAllMocks();
});
