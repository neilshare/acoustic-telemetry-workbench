# RT-20200 · Local Real-Time Audio Environment Monitoring Workbench

![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero%20(Vanilla%20HTML%2FCSS%2FJS)-19f0c2?style=flat-square&labelColor=0b1017)
![DSP Engine](https://img.shields.io/badge/Audio%20DSP-Web%20Audio%20API%20%7C%2060fps-ffb627?style=flat-square&labelColor=0b1017)
![PDF Export](https://img.shields.io/badge/Report%20Export-Offline%20PDF%201.4%20%7C%20MD%20%7C%20JSON-4aa8ff?style=flat-square&labelColor=0b1017)
![Platforms](https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%2010%2F11%20%7C%20Linux-57d996?style=flat-square&labelColor=0b1017)
![Author](https://img.shields.io/badge/Author-Neil%20(@neilshare)-ff7a1a?style=flat-square&labelColor=0b1017)
![License](https://img.shields.io/badge/License-MIT-8d9bad?style=flat-square&labelColor=0b1017)

**[简体中文文档 (README.md)](./README.md)**

---

## 1. Overview

**RT-20200** is a **zero-dependency, local-first real-time audio environment monitoring and spectral diagnostics workbench** built with vanilla HTML5, CSS3, and JavaScript. Inspired by Rohde & Schwarz / Brüel & Kjær acoustic analyzers and industrial oscilloscope instrumentation, it is designed for office noise audits, HVAC/machine anomaly troubleshooting, low-frequency hum localization, and interactive acoustics demos.

- **100% Local Processing & Zero Upload**: All microphone capture, FFT analysis, time-domain statistics, heuristic source inference, and PDF/Markdown/JSON report generation execute locally in your browser.
- **No Build Toolchain Required**: Pure HTML/CSS/JS with zero npm packages or backend dependencies. Includes a one-click [start-windows.bat](./start-windows.bat) launcher for Windows 10/11.
- **Precision Instrument UI**: Coupled logarithmic scopes, gliding amber frequency calipers, a precomputed 256-entry RGBA waterfall colormap, and strict `tabular-nums` alignment across all live telemetry readouts.

---

## 2. Signal Processing Architecture

```mermaid
flowchart LR
    A["Hardware Mic / Calibration Synth<br/>Web Audio API + getUserMedia"] --> B["AnalyserNode Capture<br/>FFT 2048 / 4096 / 8192"]
    B --> C["DSP Feature Extractor<br/>dsp-analyzer.js"]
    C --> D["Time & Band Metrics<br/>RMS / Peak / Crest / L90 / 7-Band"]
    C --> E["Parabolic Peak Finder<br/>Top-4 Peaks + Prominence + Harmonics"]
    C --> F["Range & 5D Fingerprint<br/>f_low-f_high / SFM / Mod / Pulse"]
    D --> G["Heuristic Source Classifier<br/>source-classifier.js"]
    E --> G
    F --> G
    G --> H["9-Archetype Confidence<br/>Evidence Chain + Uncertainty"]
    G --> I["SessionAggregator<br/>Leq / Lmax / L90 / Timeline"]
    C --> J["Coupled Log Scope Bay (60fps)<br/>RTA + Caliper Rail + Waterfall"]
    I --> K["Offline Multi-Format Export<br/>A4 PDF 1.4 / Markdown / JSON"]
```

---

## 3. Detailed Feature Breakdown

### 3.1 Multi-Source Audio Capture & Raw Measurement Mode (`js/audio-engine.js`)
- **Cross-Platform Device Enumeration & Classification**: Listens to `devicechange` hot-plug events and classifies `audioinput` devices into:
  - **Built-in Mic**: macOS `Built-in` / `MacBook` / `iMac`, Windows `Microphone Array` / `Intel Smart Sound` / localized equivalents.
  - **External Device**: USB microphones, USB audio interfaces (`USB Audio CODEC`, Scarlett, Rode, Shure), headsets.
  - **Virtual Router**: `BlackHole`, `Soundflower`, `Loopback`, `Stereo Mix`, `VB-Audio`, `Voicemeeter`, `NVIDIA Broadcast`, `OBS`.
- **Live Hot-Switching**: Change input device, toggle Raw Mode, or switch calibration signals while capture is active—zero page reload required.
- **Raw Measurement Mode (Default ON)**: Disables browser `autoGainControl`, `noiseSuppression`, and `echoCancellation` so steady ambient noise, mains hum, and HVAC airflow are not filtered out by WebRTC speech processing.
- **6 Built-In Calibration Test Signals**: Synthesized in real time via Web Audio API and routed through the same `AnalyserNode`:
  1. `50Hz Mains Hum`: 50 Hz fundamental with 100 / 150 / 250 Hz harmonic stack.
  2. `Steady HVAC Airflow`: Band-shaped pink noise with subtle 118 Hz fan blade tone.
  3. `Speech Formant Cadence`: Pitch-gliding sawtooth source through 3 formant filters (620 / 1380 / 2550 Hz) with ~3.8 Hz syllabic modulation and pauses.
  4. `Office Keyboard Transients`: Quiet room floor with stochastic 1.9–6 kHz crisp impulse clicks.
  5. `3.6kHz High-Freq Whine`: Narrowband 3,650 Hz tone with slow flutter plus 7,300 Hz harmonic.
  6. `Low-Freq Traffic Rumble`: Filtered brown noise (26–210 Hz) with slow 0.16 Hz pass-by swell.

### 3.2 CH-01 Coupled Logarithmic Scope Bay (`js/visualizers.js`)
All three canvases share exact horizontal logarithmic coordinates (`20 Hz – 20 kHz`):
- **Real-Time Spectrum Analyzer (RTA)**: Uses **max-hold bin aggregation** in mid/high bands (ensuring narrowband tones never slip between pixels) and **linear interpolation** in low bands for smooth curves. Features toggleable Peak-Hold trace, `L90` noise-floor line, and collision-avoiding Top-3 peak callout badges.
- **Etched Frequency Caliper Rail**: Dynamically clamps the dominant energy interval `[f_low, f_high]` derived from 48 1/6-octave sub-bands and projects vertical hairlines down into the waterfall and up into the spectrum.
- **Time-Frequency Energy Waterfall**: Uses a precomputed 256-entry RGBA lookup table (`#040608 → #0c1d3d → #008f8c → #19f0c2 → #ffb627 → #fff2d6`) scrolling downward from `NOW`, preserving spectrogram history across window resizes.
- **Synchronized Crosshair Readout**: Hovering anywhere over either scope shows a linked vertical frequency cursor and live `Hz | dB` telemetry.

### 3.3 CH-02 Volume & Dynamics / CH-03 7-Band Energy & Parabolic Peaks (`js/dsp-analyzer.js`)
- **Volume & Dynamics**: `RMS (dBFS)`, relative `dB SPL*`, 32-segment tri-zone hardware meter with peak tick, `Peak (dBFS)`, `Crest Factor (dB)`, `L90 Noise Floor`, `Stationarity Index (%)`, and loudness badge.
- **7-Band Energy Distribution**: Real-time power-domain share (`%`) and level (`dB`) for `Sub (20–60)`, `Low (60–250)`, `Low-Mid (250–500)`, `Mid (500–2k)`, `High-Mid (2k–4k)`, `High (4k–8k)`, and `Ultra (8k–20k)`.
- **Parabolic-Interpolated Top-4 Peaks**: Sub-bin quadratic frequency estimation, ±1/3-octave local prominence (`dB`), automatic `2×–7×` harmonic tagging relative to P1, and a guaranteed `maxSpectralPeak` fallback even at near-silence.

### 3.4 ID-01 5D Acoustic Fingerprint & 9-Archetype Source Inference (`js/source-classifier.js`)
- **5D Live Fingerprint Vector**: Spectral Flatness (`SFM`), Narrowband Harmonicity, Temporal Stationarity, Transient Pulse Rate (`/s`), and `2–8 Hz` Syllabic Modulation Depth.
- **Continuous Scoring + EMA Smoothing**: Evaluates 9 environmental sound archetypes (*Quiet Floor*, *Mains Hum*, *HVAC / Fan*, *Low-Freq Traffic*, *Human Speech*, *Keyboard / Office Transients*, *Impulsive Impact*, *High-Freq Whine*, *Broadband / Mixed*). Outputs primary hypothesis, confidence (`25%–95%`), co-existing secondary source warning, dynamic quantitative **evidence bullets**, and context-sensitive **uncertainty disclosures**.

### 3.5 SUM-01 Session Summary & Offline Multi-Format Export (`js/pdf-exporter.js`)
- **Session Aggregator & `FROZEN` State**: Tracks energetic `Leq`, `Lmax`, `L90`, duration, environmental grade badge, stacked source time-share bar, auto-synthesized executive diagnostic summary, and event timeline. Stopping capture releases the microphone immediately while freezing all visualizers and summary data.
- **Zero-Dependency Offline PDF 1.4 Export**: Renders a crisp high-resolution A4 canvas (`1488 × 2105 px`) directly into a standards-compliant PDF 1.4 binary (`/DCTDecode` JPEG XObject with exact byte-offset `xref` table)—zero CDN dependencies, zero print dialog popups, crisp CJK rendering on macOS & Windows. Includes:
  - **Current Maximum Peak** (spectral P1 `dB`, instant time-domain `dBFS`, and session `Lmax dBFS`)
  - **Peak Frequency** (`Hz / kHz`, band tag, and prominence)
  - **Current Dominant Frequency Range** (`f_low – f_high`, bandwidth `Δf`, concentration `%`)
  - Embedded RTA + Caliper + Waterfall snapshot, Top-4 peaks table, 7-band energy chart, brief analytical summary, evidence chain, and uncertainty notes.
- **Additional Exports**: One-click **Copy Markdown Report** and **Export JSON Snapshot**.

### 3.6 Configurable DSP Control Rack
- Analysis window presets: `Fast 1.0s · FFT 2048`, `Balanced 3.0s · FFT 4096` (default), `Steady 8.0s · FFT 8192`.
- Continuous controls: Integration window (`0.8s – 10.0s`), spectral smoothing (`0.15 – 0.92`), and sensitivity gain trim (`-20 dB` to `+36 dB`, double-click resets to `0.0 dB`).

---

## 4. Quick Start

### Windows 10 / 11
Double-click **[start-windows.bat](./start-windows.bat)**. The launcher auto-detects `py -3`, `python`, or `npx http-server`, starts a local server on `http://127.0.0.1:8765/`, and opens your default browser (falls back to `index.html` if neither Python nor Node is available).

### macOS / Linux
```bash
# Python 3
python3 -m http.server 8765 --bind 127.0.0.1

# or Node.js
npx http-server -a 127.0.0.1 -p 8765 -c-1
```

Open `http://127.0.0.1:8765/` in Chrome, Edge, Firefox, or Safari.

---

## 5. Project Structure

```text
acoustic-telemetry-workbench/
├── index.html              # Semantic workbench layout
├── start-windows.bat       # One-click Windows 10/11 launcher (ASCII + CRLF)
├── css/
│   └── workbench.css       # Dark oscilloscope design system & responsive breakpoints
├── js/
│   ├── audio-engine.js     # Device enumeration, Raw Mode & 6 calibration synths
│   ├── dsp-analyzer.js     # FFT / time-domain DSP, parabolic peaks & fingerprint features
│   ├── source-classifier.js# 9-archetype inference, evidence/uncertainty & session aggregator
│   ├── visualizers.js      # Coupled log RTA, caliper rail & 256-LUT waterfall renderer
│   ├── pdf-exporter.js     # Zero-dependency offline A4 PDF 1.4 generator
│   └── app.js              # Controller: UI wiring, 60fps scope loop & 10Hz DOM throttling
├── README.md               # Bilingual README (Chinese + English)
├── README.en.md            # Standalone English README
├── LICENSE                 # MIT License (Copyright 2026 Neil)
└── .gitignore              # Git ignore rules
```

---

## 6. Platform & Measurement Notes
- **Secure Context Requirement**: Real microphone capture (`getUserMedia`) requires `http://127.0.0.1`, `http://localhost`, or `HTTPS`. Built-in calibration signals work even without microphone permissions.
- **Windows Audio Enhancements**: For faithful steady-state ambient noise measurement, disable OS-level audio enhancements/noise suppression in *Windows Settings → Sound → Input device properties* and keep **Raw Measurement Mode** toggled on.
- **Offline Font Stack**: Automatically falls back to `DIN Alternate / SF Mono / PingFang SC` on macOS and `Bahnschrift / Cascadia Mono / Consolas / Microsoft YaHei UI` on Windows.
- **Relative SPL Disclaimer**: `dB SPL*` estimates assume typical consumer microphone sensitivity (`≈94 dB SPL @ -6 dBFS`, gain-adjusted) and are **not** a substitute for a calibrated Class 1/2 sound level meter.

---

## 7. Author & License
- **Author**: **Neil** ([@neilshare](https://github.com/neilshare))
- **License**: [MIT License](./LICENSE) — Copyright (c) 2026 Neil
