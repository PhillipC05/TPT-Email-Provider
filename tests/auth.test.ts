/**
 * Authentication Tests
 */

import request from 'supertest';
import { getDatabase } from '../src/database';
import bcrypt from 'bcryptjs';
import { ApiServer } from '../src/api';

// Mock the database
jest.mock('../src/database');

describe('Authentication API', () => {
  let app: any;
  let db: any;
  let apiServer: ApiServer;

  beforeAll(async () => {
    // Set test environment
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'test-secret-key-for-testing-only';
    
    // Create API server instance and get app
    apiServer = new ApiServer();
    app = apiServer.getApp();

    
    db = {
      prepare: jest.fn().mockReturnThis(),
      get: jest.fn(),
      run: jest.fn().mockReturnValue({ lastInsertRowid: 1 }),
      all: jest.fn().mockReturnValue([]),
    };
    
    (getDatabase as jest.Mock).mockReturnValue(db);
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/v1/auth/register', () => {
    it('should register a new user successfully', async () => {
      db.get.mockReturnValue(undefined); // No existing user

      const response = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'test@example.com',
          password: 'TestPassword123!',
          full_name: 'Test User',
        });

      expect(response.status).toBe(201);
      expect(response.body.success).toBe(true);
      expect(response.body.data.user.email).toBe('test@example.com');
      expect(response.body.data.tokens).toBeDefined();
    });

    it('should reject invalid email format', async () => {
      const response = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'invalid-email',
          password: 'TestPassword123!',
          full_name: 'Test User',
        });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
    });

    it('should reject weak password', async () => {
      const response = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'test@example.com',
          password: '123',
          full_name: 'Test User',
        });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
    });

    it('should reject duplicate email', async () => {
      db.get.mockReturnValue({ id: 1 }); // Existing user

      const response = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'existing@example.com',
          password: 'TestPassword123!',
          full_name: 'Test User',
        });

      expect(response.status).toBe(409);
      expect(response.body.success).toBe(false);
    });
  });

  describe('POST /api/v1/auth/login', () => {
    it('should login with valid credentials', async () => {
      const passwordHash = await bcrypt.hash('TestPassword123!', 10);
      
      db.get.mockReturnValue({
        id: 1,
        email: 'test@example.com',
        password_hash: passwordHash,
        is_admin: 0,
        full_name: 'Test User',
      });

      const response = await request(app)
        .post('/api/v1/auth/login')
        .send({
          email: 'test@example.com',
          password: 'TestPassword123!',
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.tokens).toBeDefined();
    });

    it('should reject invalid credentials', async () => {
      db.get.mockReturnValue(undefined);

      const response = await request(app)
        .post('/api/v1/auth/login')
        .send({
          email: 'test@example.com',
          password: 'WrongPassword',
        });

      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
    });

    it('should reject missing password', async () => {
      const response = await request(app)
        .post('/api/v1/auth/login')
        .send({
          email: 'test@example.com',
        });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
    });
  });

  describe('GET /api/v1/auth/me', () => {
    it('should return user info with valid token', async () => {
      // First login to get token
      const passwordHash = await bcrypt.hash('TestPassword123!', 10);
      
      db.get
        .mockReturnValueOnce({
          id: 1,
          email: 'test@example.com',
          password_hash: passwordHash,
          is_admin: 0,
          full_name: 'Test User',
        })
        .mockReturnValueOnce({
          id: 1,
          email: 'test@example.com',
          full_name: 'Test User',
          quota_bytes: 1073741824,
          used_bytes: 0,
          is_admin: 0,
          created_at: '2024-01-01',
        });

      const loginResponse = await request(app)
        .post('/api/v1/auth/login')
        .send({
          email: 'test@example.com',
          password: 'TestPassword123!',
        });

      const token = loginResponse.body.data.tokens.accessToken;

      const response = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.user.email).toBe('test@example.com');
    });

    it('should reject request without token', async () => {
      const response = await request(app)
        .get('/api/v1/auth/me');

      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
    });

    it('should reject request with invalid token', async () => {
      const response = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer invalid-token');

      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
    });
  });
});
