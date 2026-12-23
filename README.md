<div align="center">
  <img src="assets/icon-dark.png" alt="Vyanqora — Multi-Network Download Manager Logo" width="96" />
  <h1>Vyanqora</h1>
  <h3>Fast Multi-Network Download Manager for Windows</h3>
  <p><strong>Combine Wi-Fi, Ethernet, and USB Tethering into one faster parallel download stream.</strong></p>

  <p>
    <a href="https://github.com/rajvdalvi/Vynqora/releases/latest"><img src="https://img.shields.io/badge/Download-Windows%20Setup-007AFF?style=for-the-badge&logo=windows&logoColor=white" alt="Download Vyanqora for Windows" /></a>
    <a href="https://github.com/rajvdalvi/Vynqora/releases/latest"><img src="https://img.shields.io/badge/Extension-Chrome%20MV3-30D158?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Download Chrome Extension" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-64748B?style=for-the-badge" alt="MIT License" /></a>
  </p>

  <p>
    <a href="https://github.com/rajvdalvi/Vynqora/releases/latest"><strong>Download Latest</strong></a> •
    <a href="#features"><strong>Features</strong></a> •
    <a href="#chrome-extension"><strong>Chrome Extension</strong></a> •
    <a href="#screenshots"><strong>Screenshots</strong></a> •
    <a href="#faq"><strong>FAQ</strong></a>
  </p>
</div>

---

**Vyanqora** is a free, modern **Windows download manager** designed to speed up large HTTP/HTTPS and BitTorrent downloads by splitting files into parallel chunks across **multiple internet connections simultaneously** — including **Wi-Fi**, **Ethernet**, and **USB Tethering** — without requiring a VPN or system-wide proxy.

## Features

| Feature | Description |
| :--- | :--- |
| **Multi-Network Bonding** | Aggregate bandwidth from Wi-Fi, Ethernet, and mobile USB tethering on a single download stream. |
| **Parallel HTTP Chunk Engine** | Automatically splits range-capable files into concurrent segments with instant pause and resume. |
| **Built-In BitTorrent Support** | Download `.torrent` files and magnet links with per-network interface routing. |
| **Chrome Download Catcher** | Dedicated Manifest V3 Chrome extension catches browser downloads directly over a private local bridge (`127.0.0.1:19388–19390`). |
| **Live Throughput Telemetry** | Real-time smoothed speed graphs, per-interface stream flow, and interactive chunk verification matrix. |
| **Light & Dark Themes** | Clean translucent interface supporting both Light and Dark modes with smooth spring animations. |
| **Speed Limits & Scheduling** | Built-in slow mode, per-network bandwidth/data caps, scheduling windows, and system tray persistence. |
| **Zero Telemetry Prompt** | Clean Welcome screen and private local-first operation — no ads, no forced data collection. |

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="screenshots/downloading-dark.png" width="100%" alt="Vyanqora active multi-network download in Dark mode" />
      <br /><b>Active Bonded Download (Dark Mode)</b>
    </td>
    <td align="center" width="50%">
      <img src="screenshots/downloading-light.png" width="100%" alt="Vyanqora active multi-network download in Light mode" />
      <br /><b>Active Bonded Download (Light Mode)</b>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="screenshots/downloads-dark.png" width="100%" alt="Vyanqora downloads queue" />
      <br /><b>Downloads Queue &amp; Progress</b>
    </td>
    <td align="center" width="50%">
      <img src="screenshots/complete-dark.png" width="100%" alt="Vyanqora download completion summary" />
      <br /><b>Completion Summary &amp; Breakdown</b>
    </td>
  </tr>
</table>

---

## Installation

### Desktop App (Windows 10 / 11, x64)
1. Download **`Vyanqora-Setup.exe`** (`161.16 MB`) from the [**Releases**](https://github.com/rajvdalvi/Vynqora/releases/latest) page.
2. Run the installer — installs per-user into `%LOCALAPPDATA%\Programs\Vyanqora` with no administrator elevation required.
3. Optional checksum verification in PowerShell:
   ```powershell
   Get-FileHash .\Vyanqora-Setup.exe -Algorithm SHA256
   # Expected: BE39B07637CFC276DFAC058393AE59B761A85D9B0FC4E78163289EB89A33A290
   ```

<h2 id="chrome-extension">Chrome Extension (Direct Download Catch)</h2>

1. Download **`Vyanqora-Chrome-Extension.zip`** (`35.4 KB`) from [**Releases**](https://github.com/rajvdalvi/Vynqora/releases/latest) and extract it to a folder.
2. Open `chrome://extensions` in Google Chrome, Edge, or Brave.
3. Enable **Developer mode** (top right) and click **Load unpacked**.
4. Select the extracted folder — downloads will now hand off directly to **Vyanqora**.

---

## FAQ

**Can Vyanqora really combine Wi-Fi and USB tethering at the same time?**  
Yes. Vyanqora binds individual parallel HTTP/torrent connections directly to each active network adapter so both links download different chunks of the same file simultaneously.

**Is Vyanqora free to use?**  
Yes — Vyanqora is free with no ads and released under the [MIT License](LICENSE).

**Does the Chrome extension send my cookies anywhere online?**  
No. It communicates exclusively with your local Vyanqora desktop app on `127.0.0.1` (`ports 19388–19390`).

---

## License

Released under the [MIT License](LICENSE) — © 2026 **Raj Dalvi**.
