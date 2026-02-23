import express, { Application, Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import { config } from '../config';
import { apiLogger, logger } from '../utils/logger';
import { errorHandler } from './middleware/errorHandler';
import { rateLimiter } from './middleware/rateLimiter';


// Import routes
import { authRouter } from './routes/auth';
import { emailRouter } from './routes/email';
import { statsRouter } from './routes/stats';
import { domainRouter } from './routes/domains';
import { templateRouter } from './routes/templates';
import { webhookRouter } from './routes/webhooks';
import { apiKeyRouter } from './routes/apikeys';
import dnsRouter from './routes/dns';
import { webmailRouter } from './routes/webmail';
import { certificateRouter } from './routes/certificates';
import { spamRouter } from './routes/spam';
import { backupRouter } from './routes/backup';
import { autoconfigRouter } from './routes/autoconfig';
import { rulesRouter } from './routes/rules';
import { deliverabilityRouter } from './routes/deliverability';
import { familyRouter } from './routes/family';
import { searchRouter } from './routes/search';








// Morgan stream for logging HTTP requests

const httpLogStream = {
  write: (message: string) => {
    apiLogger.info(message.trim());
  },
};

// API Server class
export class ApiServer {
  private app: Application;
  private server: any;

  constructor() {
    this.app = express();
    this.setupMiddleware();
    this.setupRoutes();
    this.setupErrorHandling();
  }

  /**
   * Setup Express middleware
   */
  private setupMiddleware(): void {
    // Security middleware
    this.app.use(helmet());
    
    // CORS configuration
    this.app.use(cors({
      origin: config.isDevelopment ? '*' : config.CORS_ORIGIN,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key'],
      credentials: true,
    }));

    // Request parsing
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '10mb' }));

    // HTTP request logging
    this.app.use(morgan('combined', { stream: httpLogStream }));

    // Rate limiting
    this.app.use(rateLimiter);

  }

  /**
   * Setup API routes
   */
  private setupRoutes(): void {
    // Health check endpoint (no auth required)
    this.app.get('/health', (req: Request, res: Response) => {
      res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        version: '1.0.0',
        services: {
          smtp: true,
          imap: true,
          database: true,
        },
      });
    });

    // Mount API v1 routes
    this.app.use('/api/v1/auth', authRouter);
    this.app.use('/api/v1/emails', emailRouter);
    this.app.use('/api/v1/stats', statsRouter);
    this.app.use('/api/v1/domains', domainRouter);
    this.app.use('/api/v1/templates', templateRouter);
    this.app.use('/api/v1/webhooks', webhookRouter);
    this.app.use('/api/v1/apikeys', apiKeyRouter);
    this.app.use('/api/v1/dns', dnsRouter);
    this.app.use('/api/v1/webmail', webmailRouter);
    this.app.use('/api/v1/certificates', certificateRouter);
    this.app.use('/api/v1/spam', spamRouter);
    this.app.use('/api/v1/backups', backupRouter);
    this.app.use('/api/v1/rules', rulesRouter);
    this.app.use('/api/v1/deliverability', deliverabilityRouter);
    this.app.use('/api/v1/family', familyRouter);
    this.app.use('/api/v1/search', searchRouter);
    
    // Autoconfig routes (some need to be at root level for email clients)
    this.app.use('/', autoconfigRouter);









    // Root endpoint
    this.app.get('/', (req: Request, res: Response) => {
      res.json({
        name: 'TPT Email Provider API',
        version: '1.0.0',
        documentation: '/api/v1/docs',
        health: '/health',
      });
    });

    // 404 handler
    this.app.use((req: Request, res: Response) => {
      res.status(404).json({
        error: 'Not Found',
        message: `Route ${req.method} ${req.path} not found`,
      });
    });
  }

  /**
   * Setup error handling
   */
  private setupErrorHandling(): void {
    this.app.use(errorHandler);
  }

  /**
   * Start the API server
   */
  public async start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server = this.app.listen(config.API_PORT, config.HOST, () => {
        logger.info(`API server listening on ${config.HOST}:${config.API_PORT}`);
        apiLogger.info(`API server started on port ${config.API_PORT}`);
        resolve();
      });

      this.server.on('error', (err: Error) => {
        logger.error(`Failed to start API server: ${err.message}`);
        reject(err);
      });
    });
  }

  /**
   * Stop the API server
   */
  public async stop(): Promise<void> {
    return new Promise((resolve) => {
      if (this.server) {
        this.server.close(() => {
          logger.info('API server stopped');
          resolve();
        });
      } else {
        resolve();
      }
    });
  }

  /**
   * Get Express app instance (for testing)
   */
  public getApp(): Application {
    return this.app;
  }
}

// Export singleton instance
export const apiServer = new ApiServer();

// Export convenience functions
export async function startApiServer(): Promise<void> {
  return apiServer.start();
}

export async function closeApiServer(): Promise<void> {
  return apiServer.stop();
}
