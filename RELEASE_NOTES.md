# Vynqora v1.0.0 — Official Windows Release

**Release Date:** November 2026  
**Developer:** Raj Dalvi  
**Platform:** Windows 10 / 11 (`x64`)  
**Runtime:** Self-contained Electron desktop runtime (no external Node/runtime dependencies required)

---

### Highlights in v1.0.0

- **True AMOLED Black Dark Mode & Alabaster Light Mode:** Pure `#000000` OLED canvas paired with `#07080b` raised panels, synchronized Windows 11 `titleBarOverlay` controls, and crisp jewel telemetry accents (`#38bdf8` cobalt-cyan, `#10b981` Wi-Fi emerald, `#f59e0b` USB amber, `#818cf8` Ethernet periwinkle).
- **Multi-Connection Converging Logo:** Custom geometric emblem illustrating three parallel network streams uniting into a single target file on dark slate.
- **Fluid Telemetry & Download Animations:**
  - Dual-layer converging stream topology (`CombineDiagram`) with speed-scaled data packet motion and a harmonic merge-node pulse ring.
  - Smoothed cubic spline bandwidth charts (`ThroughputChart`) with soft vertical area gradients and live hover inspection.
  - Interactive chunk matrix (`BlockGrid`) and segmented progress bars with active transfer gleam sweeps and eased transitions.
- **Single-File Windows Setup:** Per-user Inno Setup 6 installer (`Vynqora-Setup.exe`) with `vynqora://` protocol registration, desktop/Start Menu icons, and automatic shell icon cache refresh.

---

### Release Assets & Checksum

| File | Platform | Size | SHA-256 Checksum |
|:---|:---:|:---:|:---|
| [**Vynqora-Setup.exe**](https://github.com/rajvdalvi/Vynqora/releases/download/v1.0.0/Vynqora-Setup.exe) | Windows 10 / 11 (x64) | 123.52 MB | `B22CEF434DACE8F0452B9576E178CA9ECB63A83098C359CE12E4AAB056CE6C40` |

---

### Installation & Verification

1. Download **`Vynqora-Setup.exe`** from the [Releases](https://github.com/rajvdalvi/Vynqora/releases) page.
2. Run the setup (installs per-user to `%LOCALAPPDATA%\Programs\Vynqora`).
3. Verify file integrity in PowerShell if desired:
   ```powershell
   Get-FileHash .\Vynqora-Setup.exe -Algorithm SHA256
   ```
