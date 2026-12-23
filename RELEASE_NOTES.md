# Vyanqora v2.0.0 — iOS 26 Liquid Glass Release

**Release Date:** December 2026  
**Developer:** Raj Dalvi  
**Platform:** Windows 10 / 11 (`x64`) + Google Chrome (Manifest V3)  
**Runtime:** Self-contained Electron desktop runtime (no external dependencies required)

---

### Highlights in v2.0.0

- **iOS 26 Liquid Glass v2 Interface:** Rebuilt with **LiqUIdify** design tokens, dual-layer specular rim highlights, living ambient caustic mesh, Apple HIG typography, and smooth **WWDC spring animations** in both **Alabaster Light** and **Obsidian Dark** modes.
- **Minimal Eye-Catching iOS App Icon:** Brand-new sapphire-to-electric-cyan Apple squircle icon expressing multiple parallel streams merging into one fast download arrow — embedded across `Vyanqora.exe`, Taskbar, System Tray, Start Menu, Desktop, and Windows Settings → Apps.
- **Clean Welcome Screen (Zero Telemetry Prompt):** Streamlined single-screen iOS Liquid Glass Welcome flow with no data-sharing nag.
- **Dedicated Vyanqora Chrome Extension (Manifest V3):**
  - Automatically catches downloads in Chrome and forwards them directly to Vyanqora over an isolated local bridge (`127.0.0.1:19388–19390`).
  - Legacy Plexo extension support has been completely removed.
  - Includes a matching Liquid Glass popup, live connection indicator, auto-catch toggle, right-click **Download with Vyanqora** menu, and extension preferences.

---

### Release Assets & Checksums

| File | Platform | Size | SHA-256 Checksum |
|:---|:---:|:---:|:---|
| [**Vyanqora-Setup.exe**](https://github.com/rajvdalvi/Vynqora/releases/download/v2.0.0/Vyanqora-Setup.exe) | Windows 10 / 11 (x64) | 161.16 MB | `BE39B07637CFC276DFAC058393AE59B761A85D9B0FC4E78163289EB89A33A290` |
| [**Vyanqora-Chrome-Extension.zip**](https://github.com/rajvdalvi/Vynqora/releases/download/v2.0.0/Vyanqora-Chrome-Extension.zip) | Chrome / Edge / Brave (MV3) | 35.4 KB | `5A800A486FF862FF483CDF128DEE5133F8A09D36BC3AC29A5C7858001CCDA285` |

---

### Installation & Verification

1. Download **`Vyanqora-Setup.exe`** and run the installer (per-user install to `%LOCALAPPDATA%\Programs\Vyanqora`, no admin elevation required).
2. *(Optional)* Extract **`Vyanqora-Chrome-Extension.zip`**, open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked** to catch downloads directly from Chrome.
3. Verify integrity in PowerShell:
   ```powershell
   Get-FileHash .\Vyanqora-Setup.exe -Algorithm SHA256
   Get-FileHash .\Vyanqora-Chrome-Extension.zip -Algorithm SHA256
   ```
