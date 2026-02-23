#!/usr/bin/env node

/**
 * TPT Email Provider - Interactive Setup Wizard
 */

const readline = require('readline');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function question(prompt) {
  return new Promise((resolve) => {
    rl.question(prompt + ' ', (answer) => {
      resolve(answer.trim());
    });
  });
}

function printSection(title) {
  console.log('\n========================================');
  console.log('  ' + title);
  console.log('========================================\n');
}

async function checkPrerequisites() {
  printSection('Checking Prerequisites');

  try {
    const nodeVersion = execSync('node --version', { encoding: 'utf8' }).trim();
    console.log('Node.js version:', nodeVersion);
  } catch {
    console.error('Node.js not found. Please install Node.js 20+');
    process.exit(1);
  }

  try {
    const npmVersion = execSync('npm --version', { encoding: 'utf8' }).trim();
    console.log('npm version:', npmVersion);
  } catch {
    console.error('npm not found');
    process.exit(1);
  }
}

async function configureDomain() {
  printSection('Domain Configuration');
  console.log('You need a registered domain to run an email server.');
  
  const domain = await question('Enter your domain (e.g., email.tptsolutions.co.nz):');
  
  if (!domain || !domain.includes('.')) {
    console.error('Invalid domain format');
    return configureDomain();
  }

  console.log('Domain configured:', domain);
  return domain;
}

async function createEnvFile(config) {
  printSection('Creating Configuration File');

  const envContent = `# TPT Email Provider Configuration
NODE_ENV=production
PORT=3000
DOMAIN=${config.domain}
SMTP_PORT=25
SMTP_SUBMISSION_PORT=587
SMTP_SSL_PORT=465
IMAP_PORT=143
IMAP_SSL_PORT=993
DB_PATH=./data/email.db
STORAGE_PATH=./data/storage
JWT_SECRET=${crypto.randomBytes(32).toString('hex')}
LOG_LEVEL=info
LOG_PATH=./logs
WINDOWS_EVENT_LOG=true
RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX_REQUESTS=100
DEFAULT_QUOTA_BYTES=1073741824
DEFAULT_DAILY_SEND_LIMIT=200
`;

  const envPath = path.join(process.cwd(), '.env');
  fs.writeFileSync(envPath, envContent);

  console.log('Configuration saved to:', envPath);
}

async function showSummary(config) {
  printSection('Setup Complete!');

  console.log('Configuration Summary:');
  console.log('  Domain:', config.domain);
  console.log('');
  console.log('Next Steps:');
  console.log('  1. Configure DNS records:');
  console.log('     - MX record: 10 mail.' + config.domain);
  console.log('     - SPF record: v=spf1 ip4:YOUR_IP ~all');
  console.log('');
  console.log('  2. Start the server: npm run dev');
  console.log('  3. Access dashboard: http://localhost:3000');
  console.log('  4. Install as Windows Service: ts-node src/windows/service.ts install');
}

async function main() {
  console.log('TPT Email Provider - Setup Wizard\n');

  await checkPrerequisites();
  const domain = await configureDomain();
  
  const config = { domain };
  await createEnvFile(config);
  await showSummary(config);

  rl.close();
}

main().catch((error) => {
  console.error('Setup failed:', error.message);
  process.exit(1);
});
