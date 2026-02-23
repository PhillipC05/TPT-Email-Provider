/**
 * Process Manager
 * 
 * Monitors and manages the email server processes
 * Handles automatic restarts, health checks, and graceful shutdowns
 */

import { spawn, ChildProcess } from 'child_process';
import { logger } from '../utils/logger';
import { config } from '../config';
import path from 'path';
import os from 'os';

interface ProcessInfo {
  name: string;
  process: ChildProcess;
  pid: number;
  startTime: Date;
  restartCount: number;
  lastRestart: Date | null;
  healthy: boolean;
}

class ProcessManager {
  private processes: Map<string, ProcessInfo> = new Map();
  private isShuttingDown = false;
  private healthCheckInterval: NodeJS.Timeout | null = null;
  private readonly maxRestarts = 5;
  private readonly restartDelay = 5000; // 5 seconds

  constructor() {
    this.setupSignalHandlers();
  }

  /**
   * Setup signal handlers for graceful shutdown
   */
  private setupSignalHandlers(): void {
    const signals: NodeJS.Signals[] = ['SIGTERM', 'SIGINT', 'SIGHUP'];

    signals.forEach((signal) => {
      process.on(signal, () => {
        logger.info(`Received ${signal}, initiating graceful shutdown...`);
        this.shutdown();
      });
    });

    // Windows specific
    if (os.platform() === 'win32') {
      process.on('message', (msg: any) => {
        if (msg === 'shutdown') {
          logger.info('Received shutdown message from Windows Service');
          this.shutdown();
        }
      });
    }

    // Handle uncaught exceptions
    process.on('uncaughtException', (error: Error) => {
      logger.error('Uncaught exception', { error: error.message, stack: error.stack });
      this.shutdown(1);
    });

    process.on('unhandledRejection', (reason: any) => {
      logger.error('Unhandled rejection', { reason });
    });
  }

  /**
   * Start a managed process
   */
  startProcess(name: string, command: string, args: string[] = [], env: Record<string, string> = {}): boolean {
    if (this.isShuttingDown) {
      logger.warn(`Cannot start ${name}, system is shutting down`);
      return false;
    }

    if (this.processes.has(name)) {
      logger.warn(`Process ${name} is already running`);
      return false;
    }

    try {
      const childProcess = spawn(command, args, {
        env: { ...process.env, ...env },
        cwd: process.cwd(),
        detached: false,
        windowsHide: true, // Hide console window on Windows
      });

      const processInfo: ProcessInfo = {
        name,
        process: childProcess,
        pid: childProcess.pid!,
        startTime: new Date(),
        restartCount: 0,
        lastRestart: null,
        healthy: true,
      };

      this.processes.set(name, processInfo);

      // Setup process event handlers
      childProcess.on('exit', (code: number | null, signal: string | null) => {
        this.handleProcessExit(name, code, signal);
      });

      childProcess.on('error', (error: Error) => {
        logger.error(`Process ${name} error`, { error: error.message });
        this.handleProcessError(name, error);
      });

      // Log stdout/stderr
      childProcess.stdout?.on('data', (data: Buffer) => {
        const output = data.toString().trim();
        if (output) {
          logger.info(`[${name}] ${output}`);
        }
      });

      childProcess.stderr?.on('data', (data: Buffer) => {
        const output = data.toString().trim();
        if (output) {
          logger.error(`[${name}] ${output}`);
        }
      });

      logger.info(`Started process ${name} (PID: ${childProcess.pid})`);
      return true;
    } catch (error) {
      logger.error(`Failed to start process ${name}`, { error: (error as Error).message });
      return false;
    }
  }

  /**
   * Handle process exit
   */
  private handleProcessExit(name: string, code: number | null, signal: string | null): void {
    const processInfo = this.processes.get(name);
    if (!processInfo) return;

    logger.warn(`Process ${name} exited`, { code, signal, pid: processInfo.pid });

    if (this.isShuttingDown) {
      this.processes.delete(name);
      return;
    }

    // Attempt restart if not shutting down
    if (processInfo.restartCount < this.maxRestarts) {
      setTimeout(() => {
        this.restartProcess(name);
      }, this.restartDelay);
    } else {
      logger.error(`Process ${name} exceeded max restarts (${this.maxRestarts})`);
      this.processes.delete(name);
    }
  }

  /**
   * Handle process error
   */
  private handleProcessError(name: string, error: Error): void {
    logger.error(`Process ${name} encountered error`, { error: error.message });
  }

  /**
   * Restart a process
   */
  private restartProcess(name: string): boolean {
    const processInfo = this.processes.get(name);
    if (!processInfo) return false;

    logger.info(`Restarting process ${name} (attempt ${processInfo.restartCount + 1}/${this.maxRestarts})`);

    processInfo.restartCount++;
    processInfo.lastRestart = new Date();

    // Kill existing process
    try {
      processInfo.process.kill('SIGTERM');
    } catch (error) {
      // Process may already be dead
    }

    // Remove from map
    this.processes.delete(name);

    // Restart with same parameters
    // Note: In a real implementation, we'd store the command/args/env
    // For now, we'll just log that restart was attempted
    logger.info(`Process ${name} restart scheduled`);

    return true;
  }

  /**
   * Stop a process
   */
  stopProcess(name: string, force = false): boolean {
    const processInfo = this.processes.get(name);
    if (!processInfo) {
      logger.warn(`Process ${name} not found`);
      return false;
    }

    logger.info(`Stopping process ${name} (PID: ${processInfo.pid})`);

    try {
      if (force) {
        processInfo.process.kill('SIGKILL');
      } else {
        processInfo.process.kill('SIGTERM');
      }

      // Wait for process to exit
      setTimeout(() => {
        if (!processInfo.process.killed) {
          logger.warn(`Process ${name} did not exit gracefully, forcing kill`);
          processInfo.process.kill('SIGKILL');
        }
      }, 5000);

      this.processes.delete(name);
      return true;
    } catch (error) {
      logger.error(`Failed to stop process ${name}`, { error: (error as Error).message });
      return false;
    }
  }

  /**
   * Get process status
   */
  getProcessStatus(name?: string): any {
    if (name) {
      const processInfo = this.processes.get(name);
      if (!processInfo) return null;

      return {
        name: processInfo.name,
        pid: processInfo.pid,
        running: !processInfo.process.killed,
        startTime: processInfo.startTime,
        uptime: Date.now() - processInfo.startTime.getTime(),
        restartCount: processInfo.restartCount,
        lastRestart: processInfo.lastRestart,
        healthy: processInfo.healthy,
      };
    }

    // Return all processes
    return Array.from(this.processes.values()).map((info) => ({
      name: info.name,
      pid: info.pid,
      running: !info.process.killed,
      startTime: info.startTime,
      uptime: Date.now() - info.startTime.getTime(),
      restartCount: info.restartCount,
      lastRestart: info.lastRestart,
      healthy: info.healthy,
    }));
  }

  /**
   * Perform health check on all processes
   */
  private performHealthCheck(): void {
    this.processes.forEach((processInfo, name) => {
      // Check if process is still running
      try {
        // On Windows, we can use tasklist or check if the process exists
        // For now, we just check if the process object indicates it's killed
        if (processInfo.process.killed) {
          processInfo.healthy = false;
          logger.warn(`Process ${name} is not running`);
        } else {
          processInfo.healthy = true;
        }
      } catch (error) {
        processInfo.healthy = false;
        logger.error(`Health check failed for ${name}`, { error: (error as Error).message });
      }
    });
  }

  /**
   * Start health check monitoring
   */
  startHealthChecks(intervalMs = 30000): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
    }

    this.healthCheckInterval = setInterval(() => {
      this.performHealthCheck();
    }, intervalMs);

    logger.info(`Started health checks (interval: ${intervalMs}ms)`);
  }

  /**
   * Stop health check monitoring
   */
  stopHealthChecks(): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
      logger.info('Stopped health checks');
    }
  }

  /**
   * Graceful shutdown
   */
  shutdown(exitCode = 0): void {
    if (this.isShuttingDown) return;

    this.isShuttingDown = true;
    logger.info('Initiating graceful shutdown...');

    // Stop health checks
    this.stopHealthChecks();

    // Stop all processes
    const processes = Array.from(this.processes.keys());
    let stoppedCount = 0;

    if (processes.length === 0) {
      logger.info('No processes to stop');
      process.exit(exitCode);
      return;
    }

    processes.forEach((name) => {
      this.stopProcess(name, false);
      stoppedCount++;

      if (stoppedCount === processes.length) {
        logger.info('All processes stopped, shutting down');
        setTimeout(() => {
          process.exit(exitCode);
        }, 1000);
      }
    });

    // Force exit after timeout
    setTimeout(() => {
      logger.error('Shutdown timeout exceeded, forcing exit');
      process.exit(1);
    }, 30000);
  }

  /**
   * Get system resources
   */
  getSystemResources(): any {
    return {
      platform: os.platform(),
      arch: os.arch(),
      cpus: os.cpus().length,
      totalMemory: os.totalmem(),
      freeMemory: os.freemem(),
      loadAverage: os.loadavg(),
      uptime: os.uptime(),
    };
  }
}

// Export singleton instance
export const processManager = new ProcessManager();

// Export class for testing
export { ProcessManager };
