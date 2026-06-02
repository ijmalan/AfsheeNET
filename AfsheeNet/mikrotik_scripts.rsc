# ==========================================
# SCRIPT 1: RESET TAGIHAN (Jalan Tanggal 27)
# ==========================================
# Script ini hanya menandai user menjadi 'BELUM-BAYAR'.
# Internet user MASIH JALAN (Profile tidak berubah).
#
/system script add name="auto-tagih" source={
    :local date [/system clock get date]
    :local day [:pick $date 8 10]
    
    # Cek apakah hari ini tanggal 25 (Ganti sesuai kebutuhan)
    :if ($day = "25") do={
        :log info "Auto Tagih Started: Marking users as BELUM-BAYAR..."
        
        # Loop semua ppp secret yang comment-nya "LUNAS" atau "lunas" atau kosong
        :foreach i in=[/ppp secret find] do={
            :local currentComment [/ppp secret get $i comment]
            :local currentProfile [/ppp secret get $i profile]
            
            # Jangan ubah jika sudah isolir atau sudah ditandai
            :if ($currentProfile != "PROFIL-ISOLIR" && $currentComment != "BELUM-BAYAR") do={
                 /ppp secret set comment="BELUM-BAYAR" $i
                 :log info ("User marked as BELUM-BAYAR: " . [/ppp secret get $i name])
            }
        }
        :log info "Auto Tagih Finished."
    }
}

# ==========================================
# SCRIPT 2: ISOLIR OTOMATIS (Jalan Tanggal 5)
# ==========================================
# Script ini mencari user yang masih 'BELUM-BAYAR'.
# Profile akan diganti ke 'PROFIL-ISOLIR' dan Profile Asli disimpan di comment.
#
/system script add name="auto-isolir" source={
    :local date [/system clock get date]
    :local day [:pick $date 8 10]
    
    # Cek apakah hari ini tanggal 6
    :if ($day = "06") do={
        :log info "Auto Isolir Started..."
        
        :foreach i in=[/ppp secret find comment="BELUM-BAYAR"] do={
            :local username [/ppp secret get $i name]
            :local oldProfile [/ppp secret get $i profile]
            
            # Pastikan dia belum terisolir
            :if ($oldProfile != "PROFIL-ISOLIR") do={
                # 1. Simpan profile asli di comment
                # 2. Ganti profile jadi PROFIL-ISOLIR
                /ppp secret set comment=("BELUM-BAYAR | " . $oldProfile) profile="PROFIL-ISOLIR" $i
                
                # 3. Tendang active connection biar efek isolir terasa
                /ppp active remove [find name=$username]
                
                :log warning ("ISOLATED: " . $username . " (Old Profile: " . $oldProfile . ")")
            }
        }
        :log info "Auto Isolir Finished."
    }
}

# ==========================================
# JADWAL / SCHEDULER
# ==========================================
/system scheduler add name="schedule-auto-tagih" on-event="auto-tagih" start-time=00:01:00 interval=1d
/system scheduler add name="schedule-auto-isolir" on-event="auto-isolir" start-time=01:00:00 interval=1d

# ==========================================
# MANUAL RUN (JALANKAN UTK RESET SEKARANG)
# ==========================================
# Copy-paste perintah di bawah ini ke Terminal New Terminal untuk reset semua user jadi BELUM-BAYAR sekarang juga.
#
# /ppp secret set comment="BELUM-BAYAR" [find profile!="PROFIL-ISOLIR" disabled=no]
