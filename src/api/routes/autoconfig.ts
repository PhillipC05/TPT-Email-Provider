/**
 * Email Client Auto-Configuration Routes
 * 
 * Provides autoconfiguration files for popular email clients
 * Supports: Thunderbird, Outlook, Apple Mail, iOS, Android
 */

import { Router, Request, Response } from 'express';
import { config } from '../../config';
import { logger } from '../../utils/logger';

const router = Router();

// Server configuration
const SERVER_CONFIG = {
  host: process.env.HOST || 'localhost',
  domain: process.env.EMAIL_DOMAIN || 'email.tptsolutions.co.nz',
  smtp: {
    hostname: process.env.SMTP_HOSTNAME || 'mail.email.tptsolutions.co.nz',
    port: 587,
    sslPort: 465,
    starttls: true,
    ssl: true,
    auth: 'plain',
  },
  imap: {
    hostname: process.env.IMAP_HOSTNAME || 'mail.email.tptsolutions.co.nz',
    port: 143,
    sslPort: 993,
    starttls: true,
    ssl: true,
    auth: 'plain',
  },
  pop3: {
    hostname: process.env.POP3_HOSTNAME || 'mail.email.tptsolutions.co.nz',
    port: 110,
    sslPort: 995,
    starttls: true,
    ssl: true,
    auth: 'plain',
  },
};


/**
 * GET /.well-known/autoconfig/mail/config-v1.1.xml
 * Thunderbird autoconfig
 */
router.get('/.well-known/autoconfig/mail/config-v1.1.xml', (req: Request, res: Response) => {
  const email = req.query.emailaddress as string || `user@${SERVER_CONFIG.domain}`;
  const username = email.split('@')[0];
  
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<clientConfig version="1.1">
  <emailProvider id="${SERVER_CONFIG.domain}">
    <domain>${SERVER_CONFIG.domain}</domain>
    <displayName>TPT Email Provider</displayName>
    <displayShortName>TPT</displayShortName>
    
    <incomingServer type="imap">
      <hostname>${SERVER_CONFIG.imap.hostname}</hostname>
      <port>${SERVER_CONFIG.imap.sslPort}</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
      <username>${email}</username>
    </incomingServer>
    
    <incomingServer type="imap">
      <hostname>${SERVER_CONFIG.imap.hostname}</hostname>
      <port>${SERVER_CONFIG.imap.port}</port>
      <socketType>STARTTLS</socketType>
      <authentication>password-cleartext</authentication>
      <username>${email}</username>
    </incomingServer>
    
    <outgoingServer type="smtp">
      <hostname>${SERVER_CONFIG.smtp.hostname}</hostname>
      <port>${SERVER_CONFIG.smtp.sslPort}</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
      <username>${email}</username>
    </outgoingServer>
    
    <outgoingServer type="smtp">
      <hostname>${SERVER_CONFIG.smtp.hostname}</hostname>
      <port>${SERVER_CONFIG.smtp.port}</port>
      <socketType>STARTTLS</socketType>
      <authentication>password-cleartext</authentication>
      <username>${email}</username>
    </outgoingServer>
    
    <documentation url="https://email.tptsolutions.co.nz/help">
      <descr lang="en">Setup instructions for TPT Email</descr>
    </documentation>
  </emailProvider>
</clientConfig>`;

  res.setHeader('Content-Type', 'application/xml');
  res.send(xml);
  
  logger.info('Thunderbird autoconfig served', { email });
});

/**
 * GET /autodiscover/autodiscover.xml
 * Outlook autodiscover (Exchange ActiveSync style)
 */
router.post('/autodiscover/autodiscover.xml', (req: Request, res: Response) => {
  // Outlook sends XML in body, parse it
  const email = extractEmailFromAutodiscover(req.body) || `user@${SERVER_CONFIG.domain}`;
  
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<Autodiscover xmlns="http://schemas.microsoft.com/exchange/autodiscover/responseschema/2006">
  <Response xmlns="http://schemas.microsoft.com/exchange/autodiscover/outlook/responseschema/2006a">
    <Account>
      <AccountType>email</AccountType>
      <Action>settings</Action>
      <Protocol>
        <Type>IMAP</Type>
        <Server>${SERVER_CONFIG.imap.hostname}</Server>
        <Port>${SERVER_CONFIG.imap.sslPort}</Port>
        <SSL>on</SSL>
        <AuthRequired>on</AuthRequired>
        <LoginName>${email}</LoginName>
      </Protocol>
      <Protocol>
        <Type>SMTP</Type>
        <Server>${SERVER_CONFIG.smtp.hostname}</Server>
        <Port>${SERVER_CONFIG.smtp.sslPort}</Port>
        <SSL>on</SSL>
        <AuthRequired>on</AuthRequired>
        <LoginName>${email}</LoginName>
      </Protocol>
    </Account>
  </Response>
</Autodiscover>`;

  res.setHeader('Content-Type', 'application/xml');
  res.send(xml);
  
  logger.info('Outlook autodiscover served', { email });
});

/**
 * GET /mail/config-v1.1.xml
 * Alternative Thunderbird path
 */
router.get('/mail/config-v1.1.xml', (req: Request, res: Response) => {
  // Redirect to main autoconfig
  res.redirect(301, '/.well-known/autoconfig/mail/config-v1.1.xml?emailaddress=' + 
    encodeURIComponent(req.query.emailaddress as string || ''));
});

/**
 * GET /email.mobileconfig
 * Apple iOS/macOS configuration profile
 */
router.get('/email.mobileconfig', (req: Request, res: Response) => {
  const email = req.query.email as string || `user@${SERVER_CONFIG.domain}`;
  const username = email.split('@')[0];
  const uuid = generateUUID();
  
  const mobileConfig = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadType</key>
      <string>com.apple.mail.managed</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>PayloadIdentifier</key>
      <string>com.tptsolutions.email.mail.${uuid}</string>
      <key>PayloadUUID</key>
      <string>${generateUUID()}</string>
      <key>PayloadDisplayName</key>
      <string>TPT Email Account</string>
      <key>PayloadDescription</key>
      <string>Configures TPT Email account for ${email}</string>
      <key>EmailAccountDescription</key>
      <string>TPT Email - ${email}</string>
      <key>EmailAccountName</key>
      <string>${email}</string>
      <key>EmailAccountType</key>
      <string>EmailTypeIMAP</string>
      <key>EmailAddress</key>
      <string>${email}</string>
      <key>IncomingMailServerAuthentication</key>
      <string>EmailAuthPassword</string>
      <key>IncomingMailServerHostName</key>
      <string>${SERVER_CONFIG.imap.hostname}</string>
      <key>IncomingMailServerPortNumber</key>
      <integer>${SERVER_CONFIG.imap.sslPort}</integer>
      <key>IncomingMailServerUseSSL</key>
      <true/>
      <key>IncomingMailServerUsername</key>
      <string>${email}</string>
      <key>OutgoingMailServerAuthentication</key>
      <string>EmailAuthPassword</string>
      <key>OutgoingMailServerHostName</key>
      <string>${SERVER_CONFIG.smtp.hostname}</string>
      <key>OutgoingMailServerPortNumber</key>
      <integer>${SERVER_CONFIG.smtp.sslPort}</integer>
      <key>OutgoingMailServerUseSSL</key>
      <true/>
      <key>OutgoingMailServerUsername</key>
      <string>${email}</string>
      <key>OutgoingPasswordSameAsIncomingPassword</key>
      <true/>
      <key>SMIMEEnabled</key>
      <false/>
    </dict>
  </array>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
  <key>PayloadIdentifier</key>
  <string>com.tptsolutions.email.${uuid}</string>
  <key>PayloadUUID</key>
  <string>${uuid}</string>
  <key>PayloadDisplayName</key>
  <string>TPT Email Configuration</string>
  <key>PayloadDescription</key>
  <string>Email account configuration for TPT Email Provider</string>
  <key>PayloadOrganization</key>
  <string>TPT Solutions</string>
</dict>
</plist>`;

  res.setHeader('Content-Type', 'application/x-apple-aspen-config');
  res.setHeader('Content-Disposition', `attachment; filename="tpt-email-${username}.mobileconfig"`);
  res.send(mobileConfig);
  
  logger.info('Apple mobileconfig served', { email });
});

/**
 * GET /api/v1/autoconfig/settings
 * JSON API for manual configuration
 */
router.get('/api/v1/autoconfig/settings', (req: Request, res: Response) => {
  const email = req.query.email as string || `user@${SERVER_CONFIG.domain}`;
  
  res.json({
    success: true,
    data: {
      email,
      provider: 'TPT Email Provider',
      domain: SERVER_CONFIG.domain,
      incoming: {
        imap: {
          hostname: SERVER_CONFIG.imap.hostname,
          port: SERVER_CONFIG.imap.port,
          sslPort: SERVER_CONFIG.imap.sslPort,
          security: 'STARTTLS / SSL',
          authentication: 'Plain password',
          username: email,
        },
        pop3: {
          hostname: SERVER_CONFIG.pop3.hostname,
          port: SERVER_CONFIG.pop3.port,
          sslPort: SERVER_CONFIG.pop3.sslPort,
          security: 'STARTTLS / SSL',
          authentication: 'Plain password',
          username: email,
        },
      },
      outgoing: {
        smtp: {
          hostname: SERVER_CONFIG.smtp.hostname,
          port: SERVER_CONFIG.smtp.port,
          sslPort: SERVER_CONFIG.smtp.sslPort,
          security: 'STARTTLS / SSL',
          authentication: 'Plain password',
          username: email,
        },
      },
      webmail: {
        url: `https://${SERVER_CONFIG.domain}/webmail`,
      },
      autoconfig: {
        thunderbird: `https://${SERVER_CONFIG.domain}/.well-known/autoconfig/mail/config-v1.1.xml?emailaddress=${encodeURIComponent(email)}`,
        outlook: `https://${SERVER_CONFIG.domain}/autodiscover/autodiscover.xml`,
        apple: `https://${SERVER_CONFIG.domain}/email.mobileconfig?email=${encodeURIComponent(email)}`,
      },
    },
  });
});

/**
 * Helper: Extract email from Outlook autodiscover XML
 */
function extractEmailFromAutodiscover(body: any): string | null {
  try {
    if (typeof body === 'string') {
      // Simple regex extraction
      const match = body.match(/<EMailAddress>([^<]+)<\/EMailAddress>/);
      return match ? match[1] : null;
    }
  } catch (e) {
    // Ignore parsing errors
  }
  return null;
}

/**
 * Helper: Generate UUID for Apple config
 */
function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

export { router as autoconfigRouter };
