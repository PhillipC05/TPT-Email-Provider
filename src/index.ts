import { initializeDatabase, closeDatabase } from './database';
import { logger } from './utils/logger';
import { config } from './config';
import { smtpServer } from './servers/smtp';
import { imapServer } from './servers/imap';
import { initializeQueues, shutdownQueues, inboundQueue, outboundQueue, retryQueue } from './queue';
import { processInboundEmail } from './processors/inbound';
import { processOutboundEmail, processRetryQueue } from './processors/outbound';

// Import server modules (will be implemented in later phases)
import { startApiServer, closeApiServer } from './api';



/**
 * Main application entry point
 */
async function main(): Promise<void> {
  try {
    logger.info('========================================');
    logger.info('TPT Email Provider Starting...');
    logger.info(`Environment: ${config.NODE_ENV}`);
    logger.info(`Domain: ${config.DOMAIN}`);
    logger.info('========================================');

    // Initialize database
    logger.info('Initializing database...');
    initializeDatabase();
    logger.info('✓ Database initialized');

    // Create required directories
    await createDirectories();
    logger.info('✓ Directories created');

    // Initialize queues
    logger.info('Initializing message queues...');
    await initializeQueues();
    logger.info('✓ Message queues initialized');

    // Set up queue processors
    setupQueueProcessors();
    logger.info('✓ Queue processors configured');

    // Phase 2 - Start SMTP Server
    logger.info('Starting SMTP server...');
    await smtpServer.start();
    logger.info('✓ SMTP server started');

    // Phase 5 - Start IMAP Server
    logger.info('Starting IMAP server...');
    await imapServer.start();
    logger.info('✓ IMAP server started');

    // Phase 6 - Start API Server
    logger.info('Starting API server...');
    await startApiServer();
    logger.info('✓ API server started');



    logger.info('========================================');
    logger.info('All services started successfully!');
    logger.info('========================================');

    // Handle graceful shutdown
    setupGracefulShutdown();

  } catch (error) {
    logger.error('Failed to start application:', error);
    process.exit(1);
  }
}

/**
 * Create required data directories
 */
async function createDirectories(): Promise<void> {
  const fs = await import('fs');
  const path = await import('path');

  const directories = [
    config.paths.maildir,
    config.paths.queue,
    config.paths.attachments,
    config.paths.logs,
    path.dirname(config.paths.db),
    config.paths.dbBackup,
    path.dirname(config.paths.tlsKey),
    path.dirname(config.paths.dkimPrivate),
  ];

  for (const dir of directories) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      logger.debug(`Created directory: ${dir}`);
    }
  }
}

/**
 * Setup queue processors
 */
function setupQueueProcessors(): void {
  // Process inbound emails
  inboundQueue.process('process-email', 5, processInboundEmail);
  
  // Process outbound emails
  outboundQueue.process('send-email', 3, processOutboundEmail);
  
  // Process retry queue
  retryQueue.process('retry-outbound', 2, processRetryQueue);
  
  logger.info('Queue processors configured:');
  logger.info('  - Inbound email processor (concurrency: 5)');
  logger.info('  - Outbound email processor (concurrency: 3)');
  logger.info('  - Retry queue processor (concurrency: 2)');
}


/**
 * Setup graceful shutdown handlers
 */
function setupGracefulShutdown(): void {
  const shutdown = async (signal: string): Promise<void> => {
    logger.info(`Received ${signal}. Starting graceful shutdown...`);

    try {
      // Close server connections
      await smtpServer.stop();
      await imapServer.stop();
      await closeApiServer();


      // Shutdown queues
      await shutdownQueues();


      // Close database
      closeDatabase();

      logger.info('Graceful shutdown completed');
      process.exit(0);
    } catch (error) {
      logger.error('Error during shutdown:', error);
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  // Handle uncaught exceptions
  process.on('uncaughtException', (error) => {
    logger.error('Uncaught exception:', error);
    shutdown('uncaughtException');
  });

  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled rejection:', reason);
    shutdown('unhandledRejection');
  });
}

// Start the application
main();
