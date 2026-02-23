/**
 * Windows Service Integration
 * 
 * This module provides Windows Service functionality using node-windows
 * Allows the email server to run as a Windows Service for production deployment
 */

import { Service } from 'node-windows';
import { logger } from '../utils/logger';
import { config } from '../config';
import path from 'path';

// Service configuration
const serviceConfig = {
  name: 'TPT Email Provider',
  description: 'TPT Email Provider - Full email server with SMTP, IMAP, and API',
  script: path.join(__dirname, '..', '..', 'src', 'index.ts'),
  nodeOptions: ['--loader', 'ts-node/esm'],
  workingDirectory: path.join(__dirname, '..', '..'),
  logPath: path.join(__dirname, '..', '..', 'logs'),
  logMode: 'roll-by-size',
  logSize: 10 * 1024 * 1024, // 10MB
  maxLogs: 5,
  env: [
    { name: 'NODE_ENV', value: 'production' },
    { name: 'PORT', value: config.PORT.toString() },
    { name: 'SMTP_PORT', value: config.SMTP_PORT.toString() },
    { name: 'IMAP_PORT', value: config.IMAP_PORT.toString() },
  ],
  allowServiceLogon: true,
  abortOnError: false,
  restartOnError: true,
  maxRestarts: 3,
  grow: 0.5, // 50% growth between restarts
  wait: 1, // 1 second between restarts
  maxRetries: 3,
};

// Create service instance
const svc = new Service(serviceConfig);

// Service event handlers
svc.on('install', () => {
  logger.info('Windows Service installed successfully');
  console.log('Service installed. Starting...');
  svc.start();
});

svc.on('alreadyinstalled', () => {
  logger.info('Windows Service already installed');
  console.log('Service already installed');
});

svc.on('invalidinstallation', () => {
  logger.error('Invalid Windows Service installation');
  console.error('Invalid installation');
});

svc.on('uninstall', () => {
  logger.info('Windows Service uninstalled');
  console.log('Service uninstalled');
});

svc.on('start', () => {
  logger.info('Windows Service started');
  console.log('Service started');
});

svc.on('stop', () => {
  logger.info('Windows Service stopped');
  console.log('Service stopped');
});

svc.on('error', (error: Error) => {
  logger.error('Windows Service error', { error: error.message, stack: error.stack });
  console.error('Service error:', error.message);
});

svc.on('stdout', (data: Buffer) => {
  const output = data.toString().trim();
  if (output) {
    console.log(output);
  }
});

svc.on('stderr', (data: Buffer) => {
  const output = data.toString().trim();
  if (output) {
    console.error(output);
    logger.error('Service stderr', { output });
  }
});

/**
 * Install the Windows Service
 */
export function installService(): void {
  logger.info('Installing Windows Service...');
  console.log('Installing TPT Email Provider service...');
  svc.install();
}

/**
 * Uninstall the Windows Service
 */
export function uninstallService(): void {
  logger.info('Uninstalling Windows Service...');
  console.log('Uninstalling TPT Email Provider service...');
  svc.uninstall();
}

/**
 * Start the Windows Service
 */
export function startService(): void {
  logger.info('Starting Windows Service...');
  console.log('Starting TPT Email Provider service...');
  svc.start();
}

/**
 * Stop the Windows Service
 */
export function stopService(): void {
  logger.info('Stopping Windows Service...');
  console.log('Stopping TPT Email Provider service...');
  svc.stop();
}

/**
 * Restart the Windows Service
 */
export function restartService(): void {
  logger.info('Restarting Windows Service...');
  console.log('Restarting TPT Email Provider service...');
  svc.stop();
  setTimeout(() => {
    svc.start();
  }, 2000);
}

/**
 * Get service status
 */
export function getServiceStatus(): { installed: boolean; running: boolean } {
  return {
    installed: (svc as any).exists || false,
    running: false, // Service status needs to be checked via Windows API
  };
}


/**
 * Check if running as Windows Service
 */
export function isRunningAsService(): boolean {
  return process.env.WINDOWS_SERVICE !== undefined;
}

// CLI handling
if (require.main === module) {
  const command = process.argv[2];
  
  switch (command) {
    case 'install':
      installService();
      break;
    case 'uninstall':
      uninstallService();
      break;
    case 'start':
      startService();
      break;
    case 'stop':
      stopService();
      break;
    case 'restart':
      restartService();
      break;
    case 'status':
      const status = getServiceStatus();
      console.log('Service Status:');
      console.log(`  Installed: ${status.installed}`);
      console.log(`  Running: ${status.running}`);
      break;
    default:
      console.log('Usage: ts-node src/windows/service.ts [install|uninstall|start|stop|restart|status]');
      process.exit(1);
  }
}

export default svc;
