import dotenv from 'dotenv';
import { z } from 'zod';
import path from 'path';

// Load environment variables
dotenv.config();

// Validation schema for environment variables
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.string().transform(Number).default('3000'),
  HOST: z.string().default('0.0.0.0'),
  
  DOMAIN: z.string().default('email.tptsolutions.co.nz'),
  PRIMARY_DOMAIN: z.string().default('tptsolutions.co.nz'),
  
  DB_PATH: z.string().default('./data/email.db'),
  DB_BACKUP_PATH: z.string().default('./data/backups'),
  
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.string().transform(Number).default('6379'),
  REDIS_PASSWORD: z.string().optional(),
  REDIS_DB: z.string().transform(Number).default('0'),
  
  SMTP_PORT: z.string().transform(Number).default('25'),
  SMTP_SUBMISSION_PORT: z.string().transform(Number).default('587'),
  SMTP_SSL_PORT: z.string().transform(Number).default('465'),
  IMAP_PORT: z.string().transform(Number).default('143'),
  IMAPS_PORT: z.string().transform(Number).default('993'),
  API_PORT: z.string().transform(Number).default('3000'),
  
  TLS_KEY_PATH: z.string().default('./certs/private.key'),
  TLS_CERT_PATH: z.string().default('./certs/certificate.crt'),
  TLS_CA_PATH: z.string().optional(),
  
  JWT_SECRET: z.string().min(32, 'JWT secret must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('24h'),
  BCRYPT_ROUNDS: z.string().transform(Number).default('12'),
  
  CORS_ORIGIN: z.string().default('*'),
  
  RATE_LIMIT_WINDOW_MS: z.string().transform(Number).default('900000'),
  RATE_LIMIT_MAX_REQUESTS: z.string().transform(Number).default('100'),
  
  MAX_MESSAGE_SIZE: z.string().transform(Number).default('26214400'),
  MAX_ATTACHMENT_SIZE: z.string().transform(Number).default('10485760'),
  MAX_RECIPIENTS: z.string().transform(Number).default('100'),
  
  QUEUE_ATTEMPTS: z.string().transform(Number).default('3'),
  QUEUE_BACKOFF_DELAY: z.string().transform(Number).default('5000'),
  
  MAILDIR_BASE_PATH: z.string().default('./data/maildir'),
  QUEUE_PATH: z.string().default('./data/queue'),
  ATTACHMENT_PATH: z.string().default('./data/attachments'),
  LOG_PATH: z.string().default('./logs'),
  
  SPAM_THRESHOLD: z.string().transform(Number).default('5.0'),
  ENABLE_GREYLISTING: z.string().transform((val) => val === 'true').default('true'),
  ENABLE_RBL_CHECKS: z.string().transform((val) => val === 'true').default('true'),
  
  DKIM_SELECTOR: z.string().default('default'),
  DKIM_PRIVATE_KEY_PATH: z.string().default('./keys/dkim.private'),
  DKIM_PUBLIC_KEY_PATH: z.string().default('./keys/dkim.public'),
  
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
  LOG_MAX_FILES: z.string().transform(Number).default('30'),
  LOG_MAX_SIZE: z.string().default('10m'),
  
  SERVICE_NAME: z.string().default('TPTEmailProvider'),
  SERVICE_DISPLAY_NAME: z.string().default('TPT Email Provider'),
  SERVICE_DESCRIPTION: z.string().default('Full email service provider for TPT Solutions'),
});

// Parse and validate environment variables
const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error('❌ Invalid environment variables:');
  parsedEnv.error.issues.forEach((issue) => {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  });
  process.exit(1);
}

// Export validated configuration
export const config = {
  ...parsedEnv.data,
  
  // Computed values
  isDevelopment: parsedEnv.data.NODE_ENV === 'development',
  isProduction: parsedEnv.data.NODE_ENV === 'production',
  isTest: parsedEnv.data.NODE_ENV === 'test',
  
  // Paths (resolved to absolute)
  paths: {
    db: path.resolve(parsedEnv.data.DB_PATH),
    dbBackup: path.resolve(parsedEnv.data.DB_BACKUP_PATH),
    maildir: path.resolve(parsedEnv.data.MAILDIR_BASE_PATH),
    queue: path.resolve(parsedEnv.data.QUEUE_PATH),
    attachments: path.resolve(parsedEnv.data.ATTACHMENT_PATH),
    logs: path.resolve(parsedEnv.data.LOG_PATH),
    tlsKey: path.resolve(parsedEnv.data.TLS_KEY_PATH),
    tlsCert: path.resolve(parsedEnv.data.TLS_CERT_PATH),
    tlsCa: parsedEnv.data.TLS_CA_PATH ? path.resolve(parsedEnv.data.TLS_CA_PATH) : undefined,
    dkimPrivate: path.resolve(parsedEnv.data.DKIM_PRIVATE_KEY_PATH),
    dkimPublic: path.resolve(parsedEnv.data.DKIM_PUBLIC_KEY_PATH),
  },
  
  // Email size limits
  limits: {
    maxMessageSize: parsedEnv.data.MAX_MESSAGE_SIZE,
    maxAttachmentSize: parsedEnv.data.MAX_ATTACHMENT_SIZE,
    maxRecipients: parsedEnv.data.MAX_RECIPIENTS,
  },
  
  // Queue configuration
  queue: {
    attempts: parsedEnv.data.QUEUE_ATTEMPTS,
    backoffDelay: parsedEnv.data.QUEUE_BACKOFF_DELAY,
  },
  
  // Rate limiting
  rateLimit: {
    windowMs: parsedEnv.data.RATE_LIMIT_WINDOW_MS,
    maxRequests: parsedEnv.data.RATE_LIMIT_MAX_REQUESTS,
  },
};

// Type export for TypeScript
export type Config = typeof config;
