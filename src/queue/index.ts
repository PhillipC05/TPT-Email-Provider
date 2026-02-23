import Queue from 'bull';
import { config } from '../config';
import { logger } from '../utils/logger';

// Track if Redis is available
let redisAvailable = false;

// Redis connection options
const redisOptions = {
  host: config.REDIS_HOST,
  port: config.REDIS_PORT,
  password: config.REDIS_PASSWORD || undefined,
};

// Queue names
export const QUEUE_NAMES = {
  INBOUND: 'inbound-email',
  OUTBOUND: 'outbound-email',
  RETRY: 'retry-email',
  DEAD_LETTER: 'dead-letter',
} as const;

// Create queues (will fail gracefully if Redis unavailable)
export const inboundQueue = new Queue(QUEUE_NAMES.INBOUND, {
  redis: redisOptions,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    removeOnComplete: 100,
    removeOnFail: 50,
  },
});

export const outboundQueue = new Queue(QUEUE_NAMES.OUTBOUND, {
  redis: redisOptions,
  defaultJobOptions: {
    attempts: 5,
    backoff: {
      type: 'exponential',
      delay: 60000,
    },
    removeOnComplete: 100,
    removeOnFail: 50,
  },
});

export const retryQueue = new Queue(QUEUE_NAMES.RETRY, {
  redis: redisOptions,
  defaultJobOptions: {
    attempts: 10,
    backoff: {
      type: 'fixed',
      delay: 300000,
    },
  },
});

export const deadLetterQueue = new Queue(QUEUE_NAMES.DEAD_LETTER, {
  redis: redisOptions,
});

// Queue event handlers (only log if Redis available)
inboundQueue.on('completed', (job) => {
  if (redisAvailable) {
    logger.info(`Inbound job ${job.id} completed`, { jobId: job.id });
  }
});

inboundQueue.on('failed', (job, err) => {
  if (redisAvailable) {
    logger.error(`Inbound job ${job.id} failed: ${err.message}`, { jobId: job.id, error: err.message });
  }
});

outboundQueue.on('completed', (job) => {
  if (redisAvailable) {
    logger.info(`Outbound job ${job.id} completed`, { jobId: job.id });
  }
});

outboundQueue.on('failed', (job, err) => {
  if (redisAvailable) {
    logger.error(`Outbound job ${job.id} failed: ${err.message}`, { jobId: job.id, error: err.message });
  }
});

// Initialize queues with timeout
export async function initializeQueues(): Promise<void> {
  logger.info('Initializing Bull queues...');
  
  try {
    // Test Redis connection with 2 second timeout
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Redis connection timeout')), 2000);
    });
    
    const pingPromise = inboundQueue.client.ping();
    
    await Promise.race([pingPromise, timeoutPromise]);
    
    redisAvailable = true;
    
    // Clean old jobs
    await inboundQueue.clean(86400000, 'completed');
    await inboundQueue.clean(604800000, 'failed');
    await outboundQueue.clean(86400000, 'completed');
    await outboundQueue.clean(604800000, 'failed');
    
    logger.info('✓ Bull queues initialized (Redis connected)');
  } catch (error) {
    redisAvailable = false;
    logger.warn('Redis not available - queues disabled. Install Redis for queue functionality.');
    logger.warn('Queue error: ' + (error as Error).message);
    logger.info('Continuing without queues - emails will be processed synchronously');
  }
}

// Check if queues are available
export function isRedisAvailable(): boolean {
  return redisAvailable;
}

// Shutdown queues
export async function shutdownQueues(): Promise<void> {
  if (!redisAvailable) {
    return;
  }
  
  logger.info('Shutting down Bull queues...');
  
  await inboundQueue.close();
  await outboundQueue.close();
  await retryQueue.close();
  await deadLetterQueue.close();
  
  logger.info('✓ Bull queues shut down');
}

// Export queue health check
export async function getQueueHealth(): Promise<{
  inbound: { waiting: number; active: number; completed: number; failed: number };
  outbound: { waiting: number; active: number; completed: number; failed: number };
}> {
  if (!redisAvailable) {
    return {
      inbound: { waiting: 0, active: 0, completed: 0, failed: 0 },
      outbound: { waiting: 0, active: 0, completed: 0, failed: 0 },
    };
  }
  
  const [inboundWaiting, inboundActive, inboundCompleted, inboundFailed] = await Promise.all([
    inboundQueue.getWaitingCount(),
    inboundQueue.getActiveCount(),
    inboundQueue.getCompletedCount(),
    inboundQueue.getFailedCount(),
  ]);
  
  const [outboundWaiting, outboundActive, outboundCompleted, outboundFailed] = await Promise.all([
    outboundQueue.getWaitingCount(),
    outboundQueue.getActiveCount(),
    outboundQueue.getCompletedCount(),
    outboundQueue.getFailedCount(),
  ]);
  
  return {
    inbound: {
      waiting: inboundWaiting,
      active: inboundActive,
      completed: inboundCompleted,
      failed: inboundFailed,
    },
    outbound: {
      waiting: outboundWaiting,
      active: outboundActive,
      completed: outboundCompleted,
      failed: outboundFailed,
    },
  };
}
