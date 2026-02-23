# TPT Email Provider - Windows Firewall Configuration
# Run as Administrator

param(
    [switch]$Remove,
    [switch]$Silent
)

# Requires Administrator privileges
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Error "This script must be run as Administrator."
    exit 1
}

# Email server ports
$Ports = @{
    SMTP = 25          # Standard SMTP
    Submission = 587   # SMTP Submission (STARTTLS)
    SMTPS = 465        # SMTP over SSL
    IMAP = 143         # Standard IMAP
    IMAPS = 993        # IMAP over SSL
    POP3 = 110         # Standard POP3
    POP3S = 995        # POP3 over SSL
    API = 3000         # REST API
}

$RulePrefix = "TPT Email Provider"

function Write-Header {
    param([string]$Message)
    Write-Host "`n========================================" -ForegroundColor Cyan
    Write-Host "  $Message" -ForegroundColor Cyan
    Write-Host "========================================`n" -ForegroundColor Cyan
}

function Test-PortInUse {
    param([int]$Port)
    
    try {
        $connections = Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue
        return $connections.Count -gt 0
    } catch {
        return $false
    }
}

function Remove-FirewallRules {
    Write-Header "Removing Firewall Rules"
    
    $rules = Get-NetFirewallRule -DisplayName "$RulePrefix*" -ErrorAction SilentlyContinue
    
    if ($rules) {
        Write-Host "Found $($rules.Count) existing rule(s). Removing..." -ForegroundColor Yellow
        $rules | Remove-NetFirewallRule
        Write-Host "✓ Firewall rules removed" -ForegroundColor Green
    } else {
        Write-Host "No existing rules found" -ForegroundColor Green
    }
}

function Add-FirewallRules {
    Write-Header "Adding Firewall Rules"
    
    foreach ($service in $Ports.Keys) {
        $port = $Ports[$service]
        $ruleName = "$RulePrefix - $service (Port $port)"
        
        # Check if port is already in use by another application
        if (Test-PortInUse -Port $port) {
            Write-Host "⚠ Port $port is already in use" -ForegroundColor Yellow
            $continue = Read-Host "Continue anyway? (y/n)"
            if ($continue -ne 'y') {
                continue
            }
        }
        
        try {
            # Create inbound rule
            New-NetFirewallRule -DisplayName $ruleName `
                -Direction Inbound `
                -LocalPort $port `
                -Protocol TCP `
                -Action Allow `
                -Profile Any `
                -Group "TPT Email Provider" `
                -Description "Allows inbound connections to TPT Email Provider $service service on port $port" `
                -ErrorAction Stop | Out-Null
            
            Write-Host "✓ Created rule: $ruleName" -ForegroundColor Green
            
            # Create outbound rule for the service
            $outboundRuleName = "$RulePrefix - $service Outbound (Port $port)"
            New-NetFirewallRule -DisplayName $outboundRuleName `
                -Direction Outbound `
                -RemotePort $port `
                -Protocol TCP `
                -Action Allow `
                -Profile Any `
                -Group "TPT Email Provider" `
                -Description "Allows outbound connections from TPT Email Provider $service service on port $port" `
                -ErrorAction Stop | Out-Null
            
            Write-Host "✓ Created outbound rule: $outboundRuleName" -ForegroundColor Green
            
        } catch {
            Write-Host "✗ Failed to create rule for $service (port $port): $_" -ForegroundColor Red
        }
    }
}

function Show-FirewallStatus {
    Write-Header "Firewall Status"
    
    $rules = Get-NetFirewallRule -DisplayName "$RulePrefix*" -ErrorAction SilentlyContinue
    
    if ($rules) {
        Write-Host "Active Rules:" -ForegroundColor Cyan
        $rules | ForEach-Object {
            $portFilter = $_ | Get-NetFirewallPortFilter
            $addressFilter = $_ | Get-NetFirewallAddressFilter
            
            $status = if ($_.Enabled -eq 'True') { "Enabled" } else { "Disabled" }
            $statusColor = if ($_.Enabled -eq 'True') { "Green" } else { "Red" }
            
            Write-Host "  $($_.DisplayName)" -NoNewline
            Write-Host " [$status]" -ForegroundColor $statusColor -NoNewline
            Write-Host " - Port: $($portFilter.LocalPort)" -ForegroundColor Gray
        }
    } else {
        Write-Host "No TPT Email Provider firewall rules found" -ForegroundColor Yellow
    }
    
    # Check Windows Firewall status
    $firewallProfiles = Get-NetFirewallProfile
    Write-Host "`nWindows Firewall Profiles:" -ForegroundColor Cyan
    $firewallProfiles | ForEach-Object {
        $status = if ($_.Enabled) { "Enabled" } else { "Disabled" }
        $statusColor = if ($_.Enabled) { "Green" } else { "Red" }
        Write-Host "  $($_.Name): " -NoNewline
        Write-Host $status -ForegroundColor $statusColor
    }
}

function Test-Connectivity {
    Write-Header "Testing Port Connectivity"
    
    foreach ($service in $Ports.Keys) {
        $port = $Ports[$service]
        
        Write-Host "Testing port $port ($service)... " -NoNewline
        
        try {
            $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $port)
            $listener.Start()
            $listener.Stop()
            Write-Host "✓ Available" -ForegroundColor Green
        } catch {
            Write-Host "✗ In use or blocked" -ForegroundColor Red
        }
    }
}

# Main execution
try {
    if ($Remove) {
        Remove-FirewallRules
    } else {
        # Check if rules already exist
        $existingRules = Get-NetFirewallRule -DisplayName "$RulePrefix*" -ErrorAction SilentlyContinue
        
        if ($existingRules -and -not $Silent) {
            Write-Host "Existing firewall rules found." -ForegroundColor Yellow
            $recreate = Read-Host "Do you want to recreate them? (y/n)"
            
            if ($recreate -eq 'y') {
                Remove-FirewallRules
            } else {
                Write-Host "Keeping existing rules." -ForegroundColor Green
                Show-FirewallStatus
                exit 0
            }
        } elseif ($existingRules -and $Silent) {
            Remove-FirewallRules
        }
        
        Add-FirewallRules
        Show-FirewallStatus
        Test-Connectivity
    }
    
    Write-Host "`n✓ Firewall configuration complete!" -ForegroundColor Green
    
} catch {
    Write-Error "Firewall configuration failed: $_"
    exit 1
}
