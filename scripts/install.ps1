# TPT Email Provider - Windows Installation Script
# Run as Administrator

param(
    [switch]$Silent,
    [string]$InstallPath = "C:\TPT-Email-Provider",
    [string]$DataPath = "C:\TPT-Email-Provider\data",
    [string]$LogPath = "C:\TPT-Email-Provider\logs",
    [string]$ServiceName = "TPT-Email-Provider",
    [switch]$SkipFirewall,
    [switch]$SkipService,
    [switch]$Development
)

# Requires Administrator privileges
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Error "This script must be run as Administrator. Please right-click and select 'Run as Administrator'."
    exit 1
}

# Configuration
$NodeVersion = "20.11.0"
$RequiredPorts = @(25, 587, 465, 143, 993, 110, 995, 3000)
$GitRepo = "https://github.com/yourusername/tpt-email-provider.git" # Update with actual repo

function Write-Header {
    param([string]$Message)
    Write-Host "`n========================================" -ForegroundColor Cyan
    Write-Host "  $Message" -ForegroundColor Cyan
    Write-Host "========================================`n" -ForegroundColor Cyan
}

function Write-Step {
    param([string]$Message)
    Write-Host "[*] $Message" -ForegroundColor Yellow
}

function Write-Success {
    param([string]$Message)
    Write-Host "[✓] $Message" -ForegroundColor Green
}

function Write-Error {
    param([string]$Message)
    Write-Host "[✗] $Message" -ForegroundColor Red
}

function Test-PortAvailable {
    param([int]$Port)
    
    try {
        $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $Port)
        $listener.Start()
        $listener.Stop()
        return $true
    } catch {
        return $false
    }
}

function Install-NodeJS {
    Write-Header "Installing Node.js"
    
    # Check if Node.js is already installed
    $nodeInstalled = $false
    try {
        $nodeVersion = node --version 2>$null
        if ($nodeVersion) {
            Write-Success "Node.js already installed: $nodeVersion"
            $nodeInstalled = $true
            
            # Check version compatibility
            $version = [System.Version]($nodeVersion -replace 'v', '')
            if ($version.Major -ge 20) {
                Write-Success "Node.js version is compatible (>= 20.0.0)"
                return
            } else {
                Write-Step "Node.js version is outdated. Upgrading..."
            }
        }
    } catch {
        # Node.js not installed
    }
    
    if (-not $nodeInstalled -or $version.Major -lt 20) {
        Write-Step "Downloading Node.js $NodeVersion..."
        
        $nodeUrl = "https://nodejs.org/dist/v$NodeVersion/node-v$NodeVersion-x64.msi"
        $nodeInstaller = "$env:TEMP\node-installer.msi"
        
        try {
            Invoke-WebRequest -Uri $nodeUrl -OutFile $nodeInstaller -UseBasicParsing
            Write-Success "Downloaded Node.js installer"
            
            Write-Step "Installing Node.js..."
            Start-Process -FilePath "msiexec.exe" -ArgumentList "/i", $nodeInstaller, "/quiet", "/norestart" -Wait
            
            # Refresh environment variables
            $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
            
            # Verify installation
            $newVersion = node --version 2>$null
            if ($newVersion) {
                Write-Success "Node.js installed successfully: $newVersion"
            } else {
                Write-Error "Node.js installation failed"
                exit 1
            }
        } catch {
            Write-Error "Failed to install Node.js: $_"
            exit 1
        }
    }
}

function Install-Git {
    Write-Header "Checking Git Installation"
    
    try {
        $gitVersion = git --version 2>$null
        if ($gitVersion) {
            Write-Success "Git already installed: $gitVersion"
            return
        }
    } catch {
        Write-Step "Git not found. Please install Git from https://git-scm.com/download/win"
        Write-Error "Git is required for installation"
        exit 1
    }
}

function Install-Redis {
    Write-Header "Checking Redis Installation"
    
    # Check if Redis is installed
    try {
        $redisInfo = Get-Command redis-server -ErrorAction SilentlyContinue
        if ($redisInfo) {
            Write-Success "Redis already installed"
            return
        }
    } catch {
        # Redis not installed
    }
    
    Write-Step "Redis not found. Redis is optional but recommended for production."
    Write-Host "  To install Redis on Windows:" -ForegroundColor Yellow
    Write-Host "  1. Download from: https://github.com/microsoftarchive/redis/releases" -ForegroundColor Gray
    Write-Host "  2. Or use Memurai (Redis-compatible): https://www.memurai.com/" -ForegroundColor Gray
    Write-Host "  3. Or install via Chocolatey: choco install redis-64" -ForegroundColor Gray
    
    if (-not $Silent) {
        $installRedis = Read-Host "Would you like to continue without Redis? (Y/n)"
        if ($installRedis -eq 'n') {
            exit 1
        }
    }
}

function Install-Application {
    Write-Header "Installing TPT Email Provider"
    
    # Create installation directory
    Write-Step "Creating installation directory: $InstallPath"
    New-Item -ItemType Directory -Force -Path $InstallPath | Out-Null
    New-Item -ItemType Directory -Force -Path $DataPath | Out-Null
    New-Item -ItemType Directory -Force -Path $LogPath | Out-Null
    
    # Check if source exists in current directory
    $sourcePath = Join-Path $PSScriptRoot ".."
    if (Test-Path (Join-Path $sourcePath "package.json")) {
        Write-Step "Copying application files..."
        Copy-Item -Path "$sourcePath\*" -Destination $InstallPath -Recurse -Force
    } else {
        Write-Step "Cloning from repository..."
        git clone $GitRepo $InstallPath
        if ($LASTEXITCODE -ne 0) {
            Write-Error "Failed to clone repository"
            exit 1
        }
    }
    
    # Install dependencies
    Write-Step "Installing Node.js dependencies..."
    Set-Location $InstallPath
    npm install --production
    
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Failed to install dependencies"
        exit 1
    }
    
    Write-Success "Dependencies installed"
    
    # Create .env file
    Write-Step "Creating configuration file..."
    $envContent = @"
# TPT Email Provider Configuration
NODE_ENV=production
PORT=3000
DOMAIN=email.tptsolutions.co.nz

# SMTP Configuration
SMTP_PORT=25
SMTP_SUBMISSION_PORT=587
SMTP_SSL_PORT=465

# IMAP Configuration
IMAP_PORT=143
IMAP_SSL_PORT=993

# Database
DB_PATH=$DataPath\email.db

# Storage
STORAGE_PATH=$DataPath\storage

# JWT Secret (CHANGE THIS!)
JWT_SECRET=$(-join ((65..90) + (97..122) | Get-Random -Count 32 | ForEach-Object { [char]$_ }))

# Logging
LOG_LEVEL=info
LOG_PATH=$LogPath

# Optional: Redis for queues
# REDIS_URL=redis://localhost:6379

# Windows Event Log
WINDOWS_EVENT_LOG=true
"@
    
    $envContent | Out-File -FilePath (Join-Path $InstallPath ".env") -Encoding UTF8
    Write-Success "Configuration file created"
    
    # Initialize database
    Write-Step "Initializing database..."
    npm run db:init 2>$null
    
    Write-Success "Application installed to $InstallPath"
}

function Configure-Firewall {
    if ($SkipFirewall) {
        Write-Header "Skipping Firewall Configuration"
        return
    }
    
    Write-Header "Configuring Windows Firewall"
    
    # Remove existing rules
    $existingRules = Get-NetFirewallRule -DisplayName "TPT Email Provider*" -ErrorAction SilentlyContinue
    if ($existingRules) {
        Write-Step "Removing existing firewall rules..."
        $existingRules | Remove-NetFirewallRule
    }
    
    # Create new rules for each port
    foreach ($port in $RequiredPorts) {
        $ruleName = "TPT Email Provider - Port $port"
        
        # Check if port is available
        if (-not (Test-PortAvailable -Port $port)) {
            Write-Error "Port $port is already in use"
            continue
        }
        
        Write-Step "Creating firewall rule for port $port..."
        
        try {
            New-NetFirewallRule -DisplayName $ruleName `
                -Direction Inbound `
                -LocalPort $port `
                -Protocol TCP `
                -Action Allow `
                -Profile Any `
                -ErrorAction Stop | Out-Null
            
            Write-Success "Firewall rule created for port $port"
        } catch {
            Write-Error "Failed to create firewall rule for port $port"
        }
    }
    
    Write-Success "Firewall configuration complete"
}

function Install-Service {
    if ($SkipService -or $Development) {
        Write-Header "Skipping Windows Service Installation"
        return
    }
    
    Write-Header "Installing Windows Service"
    
    Set-Location $InstallPath
    
    # Install service using node-windows
    Write-Step "Installing service: $ServiceName"
    node -e "require('./src/windows/service').installService()"
    
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Failed to install Windows Service"
        exit 1
    }
    
    Write-Success "Windows Service installed"
    Write-Host "`nTo manage the service:" -ForegroundColor Cyan
    Write-Host "  Start:   net start $ServiceName" -ForegroundColor Gray
    Write-Host "  Stop:    net stop $ServiceName" -ForegroundColor Gray
    Write-Host "  Status:  sc query $ServiceName" -ForegroundColor Gray
}

function Show-Summary {
    Write-Header "Installation Complete!"
    
    Write-Host "Installation Path: " -NoNewline; Write-Host $InstallPath -ForegroundColor Green
    Write-Host "Data Path:         " -NoNewline; Write-Host $DataPath -ForegroundColor Green
    Write-Host "Log Path:          " -NoNewline; Write-Host $LogPath -ForegroundColor Green
    
    Write-Host "`nServices:" -ForegroundColor Cyan
    Write-Host "  SMTP Server:     " -NoNewline; Write-Host "Port 25, 587, 465" -ForegroundColor Green
    Write-Host "  IMAP Server:     " -NoNewline; Write-Host "Port 143, 993" -ForegroundColor Green
    Write-Host "  API Server:      " -NoNewline; Write-Host "Port 3000" -ForegroundColor Green
    
    Write-Host "`nNext Steps:" -ForegroundColor Cyan
    Write-Host "  1. Configure DNS records (see DNS setup guide)" -ForegroundColor White
    Write-Host "  2. Set up TLS certificates for secure connections" -ForegroundColor White
    Write-Host "  3. Configure your email client to connect" -ForegroundColor White
    Write-Host "  4. Access the web dashboard at http://localhost:3000" -ForegroundColor White
    
    if ($Development) {
        Write-Host "`nDevelopment Mode:" -ForegroundColor Yellow
        Write-Host "  Start the server with: npm run dev" -ForegroundColor Gray
    } else {
        Write-Host "`nService Commands:" -ForegroundColor Cyan
        Write-Host "  Start:   net start $ServiceName" -ForegroundColor Gray
        Write-Host "  Stop:    net stop $ServiceName" -ForegroundColor Gray
        Write-Host "  Restart: net stop $ServiceName; net start $ServiceName" -ForegroundColor Gray
    }
    
    Write-Host "`nDocumentation: https://github.com/yourusername/tpt-email-provider/wiki" -ForegroundColor Cyan
    Write-Host "Support: support@tptsolutions.co.nz`n" -ForegroundColor Cyan
}

# Main installation flow
try {
    Write-Host "`n"
    Write-Host "  _____ _____ _____    _____                 _ _   _           _                    " -ForegroundColor Cyan
    Write-Host " |_   _|_   _|  _  |  |  ___|               (_) | | |         | |                   " -ForegroundColor Cyan
    Write-Host "   | |   | | | |/' |  | |__ _ __ ___   _ __  _| |_| |__   __ _| | ___ _ __ ___  ___ " -ForegroundColor Cyan
    Write-Host "   | |   | | |  /| |  |  __| '_ `` _ \| '_ \| | __| '_ \ / _`` | |/ _ \ '_ `` _ \/ __|" -ForegroundColor Cyan
    Write-Host "   | |   | | \ |_/ /  | |__| | | | | | |_) | | |_| | | | (_| | |  __/ | | | | \__ \" -ForegroundColor Cyan
    Write-Host "   \_/   \_/  \___/   \____/_| |_| |_| .__/|_|\__|_| |_|\__,_|_|\___|_| |_| |_|___/" -ForegroundColor Cyan
    Write-Host "                                     | |                                           " -ForegroundColor Cyan
    Write-Host "                                     |_|                                           " -ForegroundColor Cyan
    Write-Host "`n"
    
    Install-NodeJS
    Install-Git
    Install-Redis
    Install-Application
    Configure-Firewall
    Install-Service
    Show-Summary
    
    exit 0
} catch {
    Write-Error "Installation failed: $_"
    exit 1
}
