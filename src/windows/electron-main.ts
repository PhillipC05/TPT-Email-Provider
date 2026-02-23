/**
 * Electron Main Entry Point
 * 
 * This is the entry point for the Electron application
 * It loads the tray app and creates the main process
 */

import { startTrayApp } from './tray-app';

// Start the tray application
startTrayApp();

// Keep the process running
process.on('SIGINT', () => {
  console.log('Shutting down...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('Shutting down...');
  process.exit(0);
});
