# ==========================================
# SCRIPT WATCHDOG VPN / AUTO RECONNECT
# ==========================================
# Script ini berfungsi untuk mengecek koneksi internet melalui VPN.
# Jika ping gagal (RTO), script akan otomatis me-restart interface VPN.
#
# CARA PENGGUNAAN:
# 1. Ganti "VPNBersama.us-L2TP-oy" dengan nama interface VPN Anda (contoh: l2tp-out1, ovpn-out1, pptp-out1)
# 2. Copy semua text ini.
# 3. Paste di Terminal Mikrotik (New Terminal).
# ==========================================

:local InterfaceName "VPNBersama.us-L2TP-oy";
:local PingTarget "8.8.8.8";
:local FailCount 0;

# Cek apakah interface ada?
:if ([/interface find name=$InterfaceName] != "") do={
    
    :log info "VPN Watchdog: Checking $InterfaceName ping to $PingTarget...";
    
    # Coba Ping 5 kali
    :local pingResult [/ping $PingTarget interface=$InterfaceName count=5];
    
    # Jika ping 0 (semua gagal)
    :if ($pingResult = 0) do={
        :log error "VPN Watchdog: Ping FAILED! Restarting interface $InterfaceName...";
        
        # Disable Interface
        /interface set [find name=$InterfaceName] disabled=yes;
        :delay 5s;
        
        # Enable Interface
        /interface set [find name=$InterfaceName] disabled=no;
        
        :log warning "VPN Watchdog: Interface $InterfaceName has been RESTARTED.";
    } else={
        :log info "VPN Watchdog: Connection OK ($pingResult/5 replies).";
    }

} else={
    :log error "VPN Watchdog: Interface $InterfaceName NOT FOUND! Please check script configuration.";
}

# ==========================================
# SCHEDULER (PENJADWALAN)
# ==========================================
# Menjalankan script di atas setiap 1 JAM.
# Ganti interval="1h" menjadi "2h" atau "3h" jika ingin lebih lama.

/system scheduler add name="schedule-vpn-watchdog" interval=2h on-event={
    # Paste script body here if creating manually via GUI, 
    # but since this is a terminal import, we assume the script is saved or run directly.
    # BETTER APPROACH FOR TERMINAL IMPORT:
    
    :local InterfaceName "VPNBersama.us-L2TP-oy";
    :local PingTarget "8.8.8.8";
    
    :if ([/interface find name=$InterfaceName] != "") do={
       :if ([/ping $PingTarget interface=$InterfaceName count=5] = 0) do={
           :log error "VPN Down. Restarting $InterfaceName...";
           /interface set [find name=$InterfaceName] disabled=yes;
           :delay 5s;
           /interface set [find name=$InterfaceName] disabled=no;
       }
    }
}
