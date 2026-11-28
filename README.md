<div align="center">
  <img src="assets/icon-dark.png" alt="Vynqora Logo" width="88" />
  <h1>Vynqora</h1>
  <h3>Bond multiple networks into one faster download stream on Windows.</h3>

  <p>
    <a href="https://rajvdalvi.github.io/Vynqora/"><img src="https://img.shields.io/badge/Website-Live%20Showcase-38BDF8?style=flat-square" alt="Website" /></a>
    <a href="https://github.com/rajvdalvi/Vynqora/releases"><img src="https://img.shields.io/badge/Windows-10%20%2F%2011%20(x64)-0ea5e9?style=flat-square" alt="Platform" /></a>
    <a href="https://github.com/rajvdalvi/Vynqora/releases"><img src="https://img.shields.io/badge/Release-v1.0.0-10b981?style=flat-square" alt="Latest Release" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-6b7280?style=flat-square" alt="License" /></a>
    <a href="https://github.com/rajvdalvi"><img src="https://img.shields.io/badge/Developer-Raj%20Dalvi-111827?style=flat-square" alt="Developer" /></a>
  </p>

  <p>
    <strong>Vynqora</strong> speeds up HTTP and BitTorrent downloads by splitting files into parallel chunks and bonding multiple network interfaces — such as <strong>Wi-Fi</strong>, <strong>USB Tethering</strong>, and <strong>Ethernet</strong> — simultaneously inside a crisp <strong>AMOLED Black</strong> and <strong>Alabaster Light</strong> desktop interface.
  </p>

  <p>
    <a href="https://github.com/rajvdalvi/Vynqora/releases/download/v1.0.0/Vynqora-Setup.exe"><strong>Download Windows Setup</strong></a> •
    <a href="https://rajvdalvi.github.io/Vynqora/"><strong>Live Showcase</strong></a> •
    <a href="RELEASE_NOTES.md"><strong>Release Notes</strong></a> •
    <a href="#features"><strong>Features</strong></a>
  </p>
</div>

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="screenshots/downloading-dark.png" width="100%" alt="Vynqora Active Download — AMOLED Black" />
      <br />
      <b>Bonded Download Telemetry (AMOLED Black)</b>
      <br />
      <sub>Live converging stream topology, cubic spline throughput graph, and chunk matrix</sub>
    </td>
    <td align="center" width="50%">
      <img src="screenshots/downloading-light.png" width="100%" alt="Vynqora Active Download — Light Mode" />
      <br />
      <b>Alabaster Light Mode</b>
      <br />
      <sub>High-contrast light palette with matching titlebar framing and stream indicators</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="screenshots/downloads-dark.png" width="100%" alt="Vynqora Downloads Queue" />
      <br />
      <b>Downloads Queue &amp; Progress</b>
      <br />
      <sub>Per-network segmented progress bars, active network switcher, and instant filters</sub>
    </td>
    <td align="center" width="50%">
      <img src="screenshots/complete-dark.png" width="100%" alt="Vynqora Completion Summary" />
      <br />
      <b>Completion Summary &amp; Breakdown</b>
      <br />
      <sub>Peak/average speed telemetry, network contribution bar, and chunk verification summary</sub>
    </td>
  </tr>
</table>

---

<h2 id="features">Features</h2>

### Multi-Network Parallel Bonding
- **Simultaneous Interface Aggregation:** Combine **Wi-Fi**, **USB Tethering**, and **Ethernet** connections on a single download without OS-level VPN routing tricks.
- **HTTP Range Splitting & BitTorrent Support:** Automatically segments range-capable HTTP/HTTPS files into chunks (and handles magnet links / `.torrent` files via WebTorrent) with per-network stream controls.
- **Live Throughput & Chunk Telemetry:** Inspect real-time smoothed bandwidth per interface, hover over any second in the 60-second history spline, and inspect individual chunk verification inside the interactive block grid.

### AMOLED Black UI & Motion System
- **True `#000000` AMOLED Dark Mode + Alabaster Light Mode:** Zero washed-out greys, crisp `1px` hairlines, tabular monospace telemetry figures (`tabular-nums`), and automatic Windows 11 titlebar button syncing.
- **Speed-Scaled Stream Animations:** Dual-layer conduit paths animate packet streams proportionally to each interface's live throughput, paired with subtle active-bar gleams and eased `cubic-bezier(0.22, 1, 0.36, 1)` view transitions.
- **Bandwidth Controls & Scheduling:** Built-in `Slow mode` toggle, per-network speed/data limits, download scheduling windows, clipboard link detection (`Ctrl+V` / drag-and-drop), and system tray background persistence.

---

## Installation

Download **`Vynqora-Setup.exe`** (`123.52 MB`) from [Releases](https://github.com/rajvdalvi/Vynqora/releases) for Windows 10 / 11 (`x64`). Standard per-user installation installs cleanly to `%LOCALAPPDATA%\Programs\Vynqora` without requiring elevation.

See [RELEASE_NOTES.md](RELEASE_NOTES.md) for SHA-256 checksums and release verification.

---

## Project Structure

```text
Vynqora/
├── assets/                      # Multi-DPI app icon (.ico) & geometric emblem (.png)
├── docs/                        # GitHub Pages showcase website
├── installer/
│   └── Vynqora-Setup.iss        # Inno Setup 6 single-file Windows installer script
├── screenshots/                 # AMOLED Dark & Light UI captures
├── src/
│   ├── out/
│   │   ├── main/                # Electron main process, network bonding & updater
│   │   ├── preload/             # Context-isolated IPC bridge
│   │   └── renderer/            # Redesigned AMOLED UI, animations & spline charts
│   ├── resources/               # App runtime icon assets
│   └── package.json
├── .gitignore
├── LICENSE
├── README.md
└── RELEASE_NOTES.md
```

---

## Credits & License

- Released under the [MIT License](LICENSE) — © 2026 **Raj Dalvi** *(portions derived from Plexo, © 2026 Anmol Kapil, MIT License)*.
- Minimal UI craft guided by the **Unslop** methodology ([`heydamir/unslop`](https://github.com/heydamir/unslop) by Damir Sokolovsky, CC BY 4.0).
