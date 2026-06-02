# MIKROTIK SETUP GUIDE for AfsheeNet

Follow these steps to prepare your Mikrotik router for the Auto-Isolir Bot.

## 1. Enable API Service
The bot communicates with Mikrotik via the API. Ensure it is enabled.
```bash
/ip service enable api
```
*Note: The default port is 8728.*

## 2. API User Access
It is recommended to create a specific user for the bot.
```bash
/user group add name=bot-group policy=read,write,api,test,password
/user add name=botuser password=botpassword group=bot-group
```
*Update `MIKROTIK_USER` and `MIKROTIK_PASSWORD` in your `.env` file with these credentials.*

## 3. Review and Import Scripts
I have created a script file `mikrotik_scripts.rsc` that contains the logic to isolate users.

**To Import:**
1.  Open WinBox and go to **Files**.
2.  Drag and drop the `mikrotik_scripts.rsc` file into the file list.
3.  Open a **New Terminal** and run:
    ```bash
    /import mikrotik_scripts.rsc
    ```

**What the scripts do:**
-   **auto-tagih**: Runs daily at 00:01. If the date is the **1st**, it finds all users with comment `LUNAS` and changes them to `BELUM-BAYAR`.
-   **auto-isolir**: Runs daily at 01:00. If the date is the **7th**, it finds users still marked `BELUM-BAYAR`, isolates them, and saves their old profile.

## 4. Prepare PPPoE Users
**IMPORTANT**: You must set the initial comment for your active users to `LUNAS`.

-   **Initial Setup**: Mark all active/paid users as `LUNAS`.
    ```bash
    /ppp secret set [find] comment="LUNAS"
    ```
    *(Be careful, this sets ALL users. Or set them one by one).*

-   **Workflow**:
    1.  **Tanggal 1**: Script `auto-tagih` ubah status jadi `BELUM-BAYAR`.
    2.  **Tanggal 1-7**: Pelanggan bayar -> Admin ketik `!bayar user` di Bot -> Status jadi `LUNAS`.
    3.  **Tanggal 7**: Script `auto-isolir` cek yang masih `BELUM-BAYAR` -> Ganti profile ke `ISOLIR`.
    4.  **Telat Bayar**: Admin ketik `!bayar user` -> Bot kembalikan profile asli & status `LUNAS`.

## 5. Prepare Profiles
Ensure you have the profiles created in Mikrotik:
-   `ISOLIR`: This profile should limit speed or redirect to a payment page.

---
**Done!** Now your Mikrotik is ready to listen to the Bot.
