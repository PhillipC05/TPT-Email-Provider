-- TPT Email Provider Database Schema
-- SQLite compatible

-- Enable foreign keys
PRAGMA foreign_keys = ON;

-- ============================================
-- USERS AND AUTHENTICATION
-- ============================================

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    full_name TEXT,
    is_active BOOLEAN DEFAULT 1,
    is_admin BOOLEAN DEFAULT 0,
    quota_bytes INTEGER DEFAULT 1073741824, -- 1GB default
    used_bytes INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_login_at DATETIME
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_active ON users(is_active);

-- API Keys for programmatic access
CREATE TABLE IF NOT EXISTS api_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    key_hash TEXT UNIQUE NOT NULL,
    name TEXT,
    permissions TEXT DEFAULT 'send,read', -- comma-separated list
    is_active BOOLEAN DEFAULT 1,
    last_used_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);

-- Sessions for web dashboard
CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token TEXT UNIQUE NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- ============================================
-- DOMAINS
-- ============================================

CREATE TABLE IF NOT EXISTS domains (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    domain_name TEXT UNIQUE NOT NULL,
    user_id INTEGER, -- NULL for system domains
    is_verified BOOLEAN DEFAULT 0,
    verification_token TEXT,
    spf_record TEXT,
    dkim_selector TEXT DEFAULT 'default',
    dkim_public_key TEXT,
    dmarc_policy TEXT DEFAULT 'quarantine',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    verified_at DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_domains_name ON domains(domain_name);
CREATE INDEX IF NOT EXISTS idx_domains_user ON domains(user_id);
CREATE INDEX IF NOT EXISTS idx_domains_verified ON domains(is_verified);

-- ============================================
-- EMAIL STORAGE
-- ============================================

CREATE TABLE IF NOT EXISTS folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    parent_id INTEGER,
    uid_validity INTEGER NOT NULL,
    uid_next INTEGER DEFAULT 1,
    message_count INTEGER DEFAULT 0,
    unseen_count INTEGER DEFAULT 0,
    recent_count INTEGER DEFAULT 0,
    flags TEXT, -- JSON array of permanent flags
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_id) REFERENCES folders(id) ON DELETE CASCADE,
    UNIQUE(user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_folders_user ON folders(user_id);
CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id);

-- Note: Default folders are created per-user when user is created
-- System folders template (not inserted here due to FK constraints)


-- Emails table (metadata only, bodies stored in maildir)
CREATE TABLE IF NOT EXISTS emails (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT UNIQUE NOT NULL,
    user_id INTEGER NOT NULL,
    folder_id INTEGER NOT NULL,
    uid INTEGER NOT NULL,
    subject TEXT,
    sender_name TEXT,
    sender_email TEXT,
    reply_to TEXT,
    recipients_to TEXT, -- JSON array
    recipients_cc TEXT, -- JSON array
    recipients_bcc TEXT, -- JSON array
    size_bytes INTEGER,
    internal_date DATETIME DEFAULT CURRENT_TIMESTAMP,
    flags TEXT DEFAULT '[]', -- JSON array
    is_read BOOLEAN DEFAULT 0,
    is_answered BOOLEAN DEFAULT 0,
    is_flagged BOOLEAN DEFAULT 0,
    is_deleted BOOLEAN DEFAULT 0,
    is_draft BOOLEAN DEFAULT 0,
    is_recent BOOLEAN DEFAULT 1,
    is_spam BOOLEAN DEFAULT 0,
    spam_score REAL DEFAULT 0,
    has_attachments BOOLEAN DEFAULT 0,
    is_indexed BOOLEAN DEFAULT 0,

    attachment_count INTEGER DEFAULT 0,
    body_structure TEXT, -- JSON representation
    headers TEXT, -- JSON object of all headers
    storage_path TEXT, -- path to maildir file
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE CASCADE,
    UNIQUE(folder_id, uid)
);

CREATE INDEX IF NOT EXISTS idx_emails_user ON emails(user_id);
CREATE INDEX IF NOT EXISTS idx_emails_folder ON emails(folder_id);
CREATE INDEX IF NOT EXISTS idx_emails_uid ON emails(uid);
CREATE INDEX IF NOT EXISTS idx_emails_message_id ON emails(message_id);
CREATE INDEX IF NOT EXISTS idx_emails_date ON emails(internal_date);
CREATE INDEX IF NOT EXISTS idx_emails_flags ON emails(is_read, is_deleted, is_spam);

-- Attachments
CREATE TABLE IF NOT EXISTS attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email_id INTEGER NOT NULL,
    filename TEXT,
    content_type TEXT,
    size_bytes INTEGER,
    content_id TEXT,
    is_inline BOOLEAN DEFAULT 0,
    storage_path TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_attachments_email ON attachments(email_id);

-- ============================================
-- QUEUE MANAGEMENT
-- ============================================

CREATE TABLE IF NOT EXISTS outbound_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    from_email TEXT NOT NULL,
    to_email TEXT NOT NULL,
    subject TEXT,
    body_path TEXT,
    priority INTEGER DEFAULT 5, -- 1-10, lower is higher priority
    status TEXT DEFAULT 'pending', -- pending, processing, sent, failed, bounced
    retry_count INTEGER DEFAULT 0,
    max_retries INTEGER DEFAULT 3,
    next_retry_at DATETIME,
    error_message TEXT,
    remote_mta TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    sent_at DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_outbound_status ON outbound_queue(status);
CREATE INDEX IF NOT EXISTS idx_outbound_retry ON outbound_queue(next_retry_at);
CREATE INDEX IF NOT EXISTS idx_outbound_user ON outbound_queue(user_id);

CREATE TABLE IF NOT EXISTS inbound_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT NOT NULL,
    sender TEXT NOT NULL,
    recipient TEXT NOT NULL,
    subject TEXT,
    raw_path TEXT,
    status TEXT DEFAULT 'pending', -- pending, processing, delivered, failed
    error_message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    processed_at DATETIME
);

CREATE INDEX IF NOT EXISTS idx_inbound_status ON inbound_queue(status);
CREATE INDEX IF NOT EXISTS idx_inbound_recipient ON inbound_queue(recipient);

-- ============================================
-- DELIVERY TRACKING
-- ============================================

CREATE TABLE IF NOT EXISTS delivery_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email_id INTEGER,
    queue_id INTEGER,
    event_type TEXT NOT NULL, -- sent, delivered, opened, clicked, bounced, complained, unsubscribed
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    details TEXT, -- JSON object
    ip_address TEXT,
    user_agent TEXT,
    FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_delivery_email ON delivery_logs(email_id);
CREATE INDEX IF NOT EXISTS idx_delivery_event ON delivery_logs(event_type);
CREATE INDEX IF NOT EXISTS idx_delivery_time ON delivery_logs(timestamp);

-- Bounce records
CREATE TABLE IF NOT EXISTS bounce_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email_id INTEGER,
    queue_id INTEGER,
    bounce_type TEXT, -- hard, soft
    bounce_reason TEXT,
    diagnostic_code TEXT,
    remote_mta TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (email_id) REFERENCES emails(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_bounce_email ON bounce_records(email_id);

-- ============================================
-- TEMPLATES
-- ============================================

CREATE TABLE IF NOT EXISTS templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    subject TEXT,
    html_body TEXT,
    text_body TEXT,
    variables TEXT, -- JSON array of variable names
    is_active BOOLEAN DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_templates_user ON templates(user_id);

-- ============================================
-- WEBHOOKS
-- ============================================

CREATE TABLE IF NOT EXISTS webhooks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    url TEXT NOT NULL,
    secret TEXT, -- for signature verification
    events TEXT, -- JSON array of event types
    is_active BOOLEAN DEFAULT 1,
    last_triggered_at DATETIME,
    failure_count INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_webhooks_user ON webhooks(user_id);

-- Webhook delivery log
CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    webhook_id INTEGER NOT NULL,
    event_type TEXT,
    payload TEXT,
    response_status INTEGER,
    response_body TEXT,
    delivered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (webhook_id) REFERENCES webhooks(id) ON DELETE CASCADE
);

-- ============================================
-- RATE LIMITING AND QUOTAS
-- ============================================

CREATE TABLE IF NOT EXISTS rate_limits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    api_key_id INTEGER,
    ip_address TEXT,
    window_start DATETIME,
    request_count INTEGER DEFAULT 0,
    email_count INTEGER DEFAULT 0,
    UNIQUE(user_id, api_key_id, ip_address, window_start)
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);

-- ============================================
-- SECURITY AND AUDITING
-- ============================================

CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    action TEXT NOT NULL,
    resource_type TEXT,
    resource_id INTEGER,
    details TEXT, -- JSON object
    ip_address TEXT,
    user_agent TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_logs(created_at);

-- Blocked IPs (for brute force protection)
CREATE TABLE IF NOT EXISTS blocked_ips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip_address TEXT UNIQUE NOT NULL,
    reason TEXT,
    blocked_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME,
    attempt_count INTEGER DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_blocked_ip ON blocked_ips(ip_address);
CREATE INDEX IF NOT EXISTS idx_blocked_expires ON blocked_ips(expires_at);

-- Greylist entries (anti-spam)
CREATE TABLE IF NOT EXISTS greylist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_ip TEXT,
    sender_email TEXT,
    recipient_email TEXT,
    first_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
    retry_count INTEGER DEFAULT 0,
    passed_at DATETIME
);

CREATE INDEX IF NOT EXISTS idx_greylist_lookup ON greylist(sender_ip, sender_email, recipient_email);

-- ============================================
-- DNS AND REPUTATION MONITORING
-- ============================================

-- IP reputation tracking
CREATE TABLE IF NOT EXISTS ip_reputation (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT NOT NULL,
    overall_status TEXT, -- good, fair, poor
    listed_count INTEGER DEFAULT 0,
    total_checked INTEGER DEFAULT 0,
    checked_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_ip_reputation_ip ON ip_reputation(ip);
CREATE INDEX IF NOT EXISTS idx_ip_reputation_checked ON ip_reputation(checked_at);

-- Delivery metrics for reputation scoring
CREATE TABLE IF NOT EXISTS delivery_metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    date DATE DEFAULT CURRENT_DATE,
    sent INTEGER DEFAULT 0,
    delivered INTEGER DEFAULT 0,
    bounced INTEGER DEFAULT 0,
    complained INTEGER DEFAULT 0,
    opened INTEGER DEFAULT 0,
    clicked INTEGER DEFAULT 0,
    bounce_rate REAL DEFAULT 0,
    complaint_rate REAL DEFAULT 0,
    open_rate REAL DEFAULT 0,
    click_rate REAL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(user_id, date)
);

CREATE INDEX IF NOT EXISTS idx_delivery_metrics_user ON delivery_metrics(user_id);
CREATE INDEX IF NOT EXISTS idx_delivery_metrics_date ON delivery_metrics(date);

-- Domain DNS validation results
CREATE TABLE IF NOT EXISTS domain_dns_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    domain_id INTEGER NOT NULL,
    has_mx BOOLEAN,
    has_spf BOOLEAN,
    has_dkim BOOLEAN,
    has_dmarc BOOLEAN,
    spf_valid BOOLEAN,
    dmarc_valid BOOLEAN,
    errors TEXT, -- JSON array
    warnings TEXT, -- JSON array
    checked_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (domain_id) REFERENCES domains(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_domain_dns_domain ON domain_dns_checks(domain_id);

-- ============================================
-- TLS CERTIFICATES
-- ============================================

CREATE TABLE IF NOT EXISTS certificates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    domain TEXT NOT NULL,
    email TEXT NOT NULL,
    type TEXT NOT NULL, -- letsencrypt, selfsigned, custom
    issued_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME,
    last_renewed_at DATETIME,
    auto_renew BOOLEAN DEFAULT 1,
    cert_path TEXT,
    key_path TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_certificates_domain ON certificates(domain);
CREATE INDEX IF NOT EXISTS idx_certificates_expires ON certificates(expires_at);

-- ============================================
-- PARENTAL CONTROLS (for family accounts)
-- ============================================

CREATE TABLE IF NOT EXISTS parental_controls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE,
    content_filter BOOLEAN DEFAULT 0,
    time_restrictions BOOLEAN DEFAULT 0,
    allowed_senders TEXT, -- JSON array
    blocked_senders TEXT, -- JSON array
    allowed_hours_start TIME,
    allowed_hours_end TIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_parental_controls_user ON parental_controls(user_id);


-- ============================================
-- BACKUPS
-- ============================================

CREATE TABLE IF NOT EXISTS backups (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    format TEXT NOT NULL, -- json, eml, mbox, pst
    file_path TEXT NOT NULL,
    size_bytes INTEGER DEFAULT 0,
    email_count INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_backups_user ON backups(user_id);
CREATE INDEX IF NOT EXISTS idx_backups_created ON backups(created_at);
