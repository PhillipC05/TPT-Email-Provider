import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import path from 'path';
import { config } from '../config';

// Define log format
const logFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  winston.format.splat(),
  winston.format.json()
);

const consoleFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.colorize(),
  winston.format.printf(({ level, message, timestamp, ...metadata }) => {
    let msg = `${timestamp} [${level}]: ${message}`;
    if (Object.keys(metadata).length > 0) {
      msg += ` ${JSON.stringify(metadata)}`;
    }
    return msg;
  })
);

// Create transports array
const transports: winston.transport[] = [];

// Console transport (always enabled in development, errors only in production)
if (config.isDevelopment) {
  transports.push(
    new winston.transports.Console({
      format: consoleFormat,
      level: 'debug',
    })
  );
} else {
  transports.push(
    new winston.transports.Console({
      format: consoleFormat,
      level: 'error',
    })
  );
}

// File transport with rotation
const fileTransport = new DailyRotateFile({
  filename: path.join(config.paths.logs, 'application-%DATE%.log'),
  datePattern: 'YYYY-MM-DD',
  zippedArchive: true,
  maxSize: config.LOG_MAX_SIZE,
  maxFiles: config.LOG_MAX_FILES,
  format: logFormat,
  level: config.LOG_LEVEL,
});

transports.push(fileTransport);

// Separate error log
const errorTransport = new DailyRotateFile({
  filename: path.join(config.paths.logs, 'error-%DATE%.log'),
  datePattern: 'YYYY-MM-DD',
  zippedArchive: true,
  maxSize: config.LOG_MAX_SIZE,
  maxFiles: config.LOG_MAX_FILES,
  format: logFormat,
  level: 'error',
});

transports.push(errorTransport);

// SMTP transaction log
const smtpTransport = new DailyRotateFile({
  filename: path.join(config.paths.logs, 'smtp-%DATE%.log'),
  datePattern: 'YYYY-MM-DD',
  zippedArchive: true,
  maxSize: config.LOG_MAX_SIZE,
  maxFiles: config.LOG_MAX_FILES,
  format: logFormat,
  level: 'info',
});

transports.push(smtpTransport);

// IMAP transaction log
const imapTransport = new DailyRotateFile({
  filename: path.join(config.paths.logs, 'imap-%DATE%.log'),
  datePattern: 'YYYY-MM-DD',
  zippedArchive: true,
  maxSize: config.LOG_MAX_SIZE,
  maxFiles: config.LOG_MAX_FILES,
  format: logFormat,
  level: 'info',
});

transports.push(imapTransport);

// Create logger instance
export const logger = winston.createLogger({
  level: config.LOG_LEVEL,
  defaultMeta: { service: 'tpt-email-provider' },
  transports,
  exitOnError: false,
});

// Create specialized loggers
export const smtpLogger = logger.child({ component: 'smtp' });
export const imapLogger = logger.child({ component: 'imap' });
export const apiLogger = logger.child({ component: 'api' });
export const queueLogger = logger.child({ component: 'queue' });
export const dbLogger = logger.child({ component: 'database' });
export const securityLogger = logger.child({ component: 'security' });

// Stream for Morgan HTTP logging
export const httpLogStream = {
  write: (message: string): void => {
    logger.info(message.trim());
  },
};

// Helper functions for common log patterns
export const logError = (error: Error, context?: Record<string, unknown>): void => {
  logger.error(error.message, {
    stack: error.stack,
    ...context,
  });
};

export const logSecurityEvent = (
  event: string,
  details: Record<string, unknown>
): void => {
  securityLogger.warn(event, details);
};

export const logEmailTransaction = (
  direction: 'inbound' | 'outbound',
  messageId: string,
  from: string,
  to: string[],
  status: string,
  details?: Record<string, unknown>
): void => {
  const logData = {
    direction,
    messageId,
    from,
    to,
    status,
    ...details,
  };

  if (direction === 'inbound') {
    smtpLogger.info('Inbound email transaction', logData);
  } else {
    smtpLogger.info('Outbound email transaction', logData);
  }
};

export const logImapSession = (
  sessionId: string,
  userId: string,
  command: string,
  details?: Record<string, unknown>
): void => {
  imapLogger.info('IMAP session activity', {
    sessionId,
    userId,
    command,
    ...details,
  });
};
