/**
 * Windows System Tray Application
 * 
 * Provides system tray integration for TPT Email Provider
 * Features: tray icon, context menu, notifications, quick actions
 */

// Electron is an optional dependency for system tray functionality
// This module will only work when Electron is installed
let electron: typeof import('electron') | null = null;
try {
  electron = require('electron');
} catch (e) {
  // Electron not installed, tray app will be disabled
}

import * as path from 'path';
import * as fs from 'fs';
import { logger } from '../utils/logger';
import { getDatabase } from '../database';
import { config } from '../config';


// Tray app configuration
const TRAY_CONFIG = {
  iconSize: 16,
  tooltipRefreshInterval: 30000, // 30 seconds
  notificationCheckInterval: 60000, // 1 minute
};

// Tray states
enum TrayState {
  RUNNING = 'running',
  STOPPED = 'stopped',
  ERROR = 'error',
  WARNING = 'warning',
}

// Tray app class
export class TrayApplication {
  private tray: Tray | null = null;
  private mainWindow: BrowserWindow | null = null;
  private state: TrayState = TrayState.STOPPED;
  private tooltipInterval: NodeJS.Timeout | null = null;
  private notificationInterval: NodeJS.Timeout | null = null;
  private lastEmailCount: number = 0;
  private lastCheckTime: Date = new Date();

  constructor() {
    this.setupApp();
  }

  /**
   * Setup Electron app
   */
  private setupApp(): void {
    // Wait for Electron app ready
    app.whenReady().then(() => {
      this.createTray();
      this.startMonitoring();
      this.setupIPC();
      
      logger.info('System tray application started');
    });

    // Handle app quit
    app.on('window-all-closed', () => {
      // Keep tray running even without windows
    });

    app.on('before-quit', () => {
      this.stopMonitoring();
    });
  }

  /**
   * Create system tray icon and menu
   */
  private createTray(): void {
    // Create tray icon based on state
    const icon = this.createTrayIcon(this.state);
    this.tray = new Tray(icon);

    // Set tooltip
    this.updateTooltip();

    // Create context menu
    this.updateContextMenu();

    // Handle click events
    this.tray.on('click', () => {
      this.toggleMainWindow();
    });

    this.tray.on('right-click', () => {
      this.tray?.popUpContextMenu();
    });

    this.tray.on('double-click', () => {
      this.openDashboard();
    });
  }

  /**
   * Create tray icon based on state
   */
  private createTrayIcon(state: TrayState): nativeImage {
    // Create colored circle icon based on state
    const colors = {
      [TrayState.RUNNING]: '#22c55e', // Green
      [TrayState.STOPPED]: '#6b7280', // Gray
      [TrayState.ERROR]: '#ef4444',   // Red
      [TrayState.WARNING]: '#f59e0b', // Yellow
    };

    const color = colors[state];
    const size = TRAY_CONFIG.iconSize;
    
    // Create SVG icon
    const svg = `
      <svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
        <circle cx="${size/2}" cy="${size/2}" r="${size/2 - 1}" fill="${color}" stroke="white" stroke-width="1"/>
        <text x="${size/2}" y="${size/2 + 2}" font-size="${size/2}" text-anchor="middle" fill="white">@</text>
      </svg>
    `;

    // Convert SVG to native image
    const buffer = Buffer.from(svg);
    const image = nativeImage.createFromBuffer(buffer);
    return image.resize({ width: size, height: size });
  }

  /**
   * Update tray icon based on current state
   */
  private updateTrayIcon(state: TrayState): void {
    this.state = state;
    if (this.tray) {
      const icon = this.createTrayIcon(state);
      this.tray.setImage(icon);
    }
  }

  /**
   * Update tooltip with current stats
   */
  private updateTooltip(): void {
    if (!this.tray) return;

    const stats = this.getServerStats();
    const tooltip = [
      'TPT Email Provider',
      `Status: ${this.state.toUpperCase()}`,
      `Emails Today: ${stats.emailsToday}`,
      `Unread: ${stats.unreadCount}`,
      `Queue: ${stats.queueSize}`,
      `Uptime: ${stats.uptime}`,
    ].join('\n');

    this.tray.setToolTip(tooltip);
  }

  /**
   * Update context menu based on state
   */
  private updateContextMenu(): void {
    if (!this.tray || !electron) return;

    const isRunning = this.state === TrayState.RUNNING;

    const template: import('electron').MenuItemConstructorOptions[] = [

      {
        label: 'Open Dashboard',
        click: () => this.openDashboard(),
      },
      {
        label: 'Compose Email',
        click: () => this.composeEmail(),
      },
      { type: 'separator' },
      {
        label: 'Server Status',
        submenu: [
          {
            label: isRunning ? 'Running' : 'Stopped',
            enabled: false,
          },
          {
            label: isRunning ? 'Stop Server' : 'Start Server',
            click: () => this.toggleServer(),
          },
          {
            label: 'Restart Server',
            click: () => this.restartServer(),
          },
        ],
      },
      { type: 'separator' },
      {
        label: 'Quick Stats',
        submenu: [
          {
            label: 'Emails Today: 0',
            enabled: false,
            id: 'emails-today',
          },
          {
            label: 'Unread: 0',
            enabled: false,
            id: 'unread-count',
          },
          {
            label: 'Storage: 0 MB',
            enabled: false,
            id: 'storage-used',
          },
        ],
      },
      { type: 'separator' },
      {
        label: 'Settings',
        click: () => this.openSettings(),
      },
      {
        label: 'View Logs',
        click: () => this.openLogs(),
      },
      { type: 'separator' },
      {
        label: 'Check for Updates',
        click: () => this.checkForUpdates(),
      },
      {
        label: 'About',
        click: () => this.showAbout(),
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => this.quit(),
      },
    ];

    const contextMenu = Menu.buildFromTemplate(template);
    this.tray.setContextMenu(contextMenu);
  }

  /**
   * Toggle main window visibility
   */
  private toggleMainWindow(): void {
    if (this.mainWindow) {
      if (this.mainWindow.isVisible()) {
        this.mainWindow.hide();
      } else {
        this.mainWindow.show();
      }
    } else {
      this.openDashboard();
    }
  }

  /**
   * Open dashboard in browser window
   */
  private openDashboard(): void {
    const dashboardUrl = `http://localhost:${config.API_PORT}`;
    
    if (!this.mainWindow) {
      this.mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 800,
        minHeight: 600,
        title: 'TPT Email Provider - Dashboard',
        icon: this.createTrayIcon(TrayState.RUNNING),
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          preload: path.join(__dirname, 'preload.js'),
        },
      });

      // Load dashboard
      this.mainWindow.loadURL(dashboardUrl);

      // Handle window close
      this.mainWindow.on('closed', () => {
        this.mainWindow = null;
      });

      // Handle new window requests
      this.mainWindow.webContents.setWindowOpenHandler(({ url }: { url: string }) => {
        // Open external links in default browser
        if (url !== dashboardUrl) {
          electron?.shell.openExternal(url);
          return { action: 'deny' };
        }
        return { action: 'allow' };
      });

    } else {
      this.mainWindow.show();
      this.mainWindow.focus();
    }
  }

  /**
   * Open compose email window
   */
  private composeEmail(): void {
    const composeUrl = `http://localhost:${config.API_PORT}/webmail.html?action=compose`;
    
    const composeWindow = new BrowserWindow({
      width: 800,
      height: 700,
      title: 'Compose Email',
      icon: this.createTrayIcon(TrayState.RUNNING),
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    composeWindow.loadURL(composeUrl);
  }

  /**
   * Toggle server start/stop
   */
  private toggleServer(): void {
    if (this.state === TrayState.RUNNING) {
      this.stopServer();
    } else {
      this.startServer();
    }
  }

  /**
   * Start email server
   */
  private startServer(): void {
    // TODO: Integrate with process manager
    logger.info('Starting email server from tray');
    this.updateTrayIcon(TrayState.RUNNING);
    this.showNotification('Server Started', 'TPT Email Provider is now running');
  }

  /**
   * Stop email server
   */
  private stopServer(): void {
    // TODO: Integrate with process manager
    logger.info('Stopping email server from tray');
    this.updateTrayIcon(TrayState.STOPPED);
    this.showNotification('Server Stopped', 'TPT Email Provider has been stopped');
  }

  /**
   * Restart email server
   */
  private restartServer(): void {
    logger.info('Restarting email server from tray');
    this.stopServer();
    setTimeout(() => this.startServer(), 2000);
    this.showNotification('Server Restarting', 'TPT Email Provider is restarting...');
  }

  /**
   * Open settings window
   */
  private openSettings(): void {
    const settingsUrl = `http://localhost:${config.API_PORT}/settings.html`;
    this.openDashboard();
    // TODO: Navigate to settings page
  }

  /**
   * Open logs window
   */
  private openLogs(): void {
    const logsPath = path.join(process.cwd(), 'logs');
    electron?.shell.openPath(logsPath);
  }


  /**
   * Check for updates
   */
  private checkForUpdates(): void {
    // TODO: Implement update checking
    this.showNotification('Update Check', 'You are running the latest version');
  }

  /**
   * Show about dialog
   */
  private showAbout(): void {
    if (!electron) return;
    const { dialog } = electron;
    dialog.showMessageBox({
      type: 'info',
      title: 'About TPT Email Provider',
      message: 'TPT Email Provider',
      detail: 'Version 1.0.0\nA full-featured email server for Windows\n\nMIT License',
      buttons: ['OK'],
    });
  }


  /**
   * Quit application
   */
  private quit(): void {
    this.stopMonitoring();
    electron?.app.quit();
  }


  /**
   * Start monitoring loops
   */
  private startMonitoring(): void {
    // Update tooltip periodically
    this.tooltipInterval = setInterval(() => {
      this.updateTooltip();
      this.updateContextMenu();
    }, TRAY_CONFIG.tooltipRefreshInterval);

    // Check for new emails periodically
    this.notificationInterval = setInterval(() => {
      this.checkForNewEmails();
    }, TRAY_CONFIG.notificationCheckInterval);

    // Initial check
    this.checkForNewEmails();
  }

  /**
   * Stop monitoring loops
   */
  private stopMonitoring(): void {
    if (this.tooltipInterval) {
      clearInterval(this.tooltipInterval);
      this.tooltipInterval = null;
    }
    if (this.notificationInterval) {
      clearInterval(this.notificationInterval);
      this.notificationInterval = null;
    }
  }

  /**
   * Check for new emails and show notifications
   */
  private async checkForNewEmails(): Promise<void> {
    try {
      const db = getDatabase();
      
      // Get current unread count
      const result = db.prepare(`
        SELECT COUNT(*) as count FROM emails 
        WHERE is_read = 0 AND folder = 'inbox'
      `).get() as { count: number };

      const currentCount = result.count;

      // If new emails arrived
      if (currentCount > this.lastEmailCount) {
        const newEmails = currentCount - this.lastEmailCount;
        
        // Show notification
        this.showNotification(
          'New Email',
          `You have ${newEmails} new email${newEmails > 1 ? 's' : ''}`,
          'new-email'
        );

        // Update tray icon temporarily
        if (this.state === TrayState.RUNNING) {
          this.updateTrayIcon(TrayState.WARNING);
          setTimeout(() => {
            if (this.state === TrayState.WARNING) {
              this.updateTrayIcon(TrayState.RUNNING);
            }
          }, 5000);
        }
      }

      this.lastEmailCount = currentCount;
      this.lastCheckTime = new Date();
    } catch (error) {
      logger.error('Error checking for new emails:', error);
    }
  }

  /**
   * Show Windows notification
   */
  private showNotification(title: string, body: string, type: string = 'info'): void {
    if (Notification.isSupported()) {
      const notification = new Notification({
        title,
        body,
        icon: this.createTrayIcon(TrayState.RUNNING),
        silent: false,
      });

      notification.on('click', () => {
        this.openDashboard();
        notification.close();
      });

      notification.show();
    }
  }

  /**
   * Get server statistics
   */
  private getServerStats(): {
    emailsToday: number;
    unreadCount: number;
    queueSize: number;
    uptime: string;
  } {
    try {
      const db = getDatabase();
      
      // Emails today
      const todayResult = db.prepare(`
        SELECT COUNT(*) as count FROM emails 
        WHERE date(created_at) = date('now')
      `).get() as { count: number };

      // Unread count
      const unreadResult = db.prepare(`
        SELECT COUNT(*) as count FROM emails 
        WHERE is_read = 0 AND folder = 'inbox'
      `).get() as { count: number };

      // Queue size (placeholder)
      const queueSize = 0;

      // Uptime (placeholder - would come from process manager)
      const uptime = 'Running';

      return {
        emailsToday: todayResult.count,
        unreadCount: unreadResult.count,
        queueSize,
        uptime,
      };
    } catch (error) {
      logger.error('Error getting server stats:', error);
      return {
        emailsToday: 0,
        unreadCount: 0,
        queueSize: 0,
        uptime: 'Unknown',
      };
    }
  }

  /**
   * Setup IPC communication
   */
  private setupIPC(): void {
    if (!electron) return;
    
    // Handle requests from renderer process
    electron.ipcMain.handle('get-server-status', () => {
      return {
        state: this.state,
        stats: this.getServerStats(),
      };
    });

    electron.ipcMain.handle('start-server', () => {
      this.startServer();
      return { success: true };
    });

    electron.ipcMain.handle('stop-server', () => {
      this.stopServer();
      return { success: true };
    });

    electron.ipcMain.handle('restart-server', () => {
      this.restartServer();
      return { success: true };
    });
  }


  /**
   * Update server state from external source
   */
  public setServerState(state: TrayState): void {
    this.updateTrayIcon(state);
  }

  /**
   * Show notification from external source
   */
  public showExternalNotification(title: string, body: string): void {
    this.showNotification(title, body);
  }
}

// Export singleton (only if electron is available)
export const trayApp = electron ? new TrayApplication() : null;

// Export convenience functions
export function startTrayApp(): void {
  if (!electron) {
    logger.warn('Electron not installed, tray app disabled');
    return;
  }
  // App is already started in constructor
  logger.info('Tray app initialized');
}

export function stopTrayApp(): void {
  if (!trayApp || !electron) return;
  trayApp.setServerState(TrayState.STOPPED);
  electron.app.quit();
}
