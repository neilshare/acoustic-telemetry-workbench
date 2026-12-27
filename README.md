# RT-20200 · 本地实时音频环境监测工作台
## Local Real-Time Audio Environment Monitoring & Spectral Diagnostics Workbench

![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero%20(Vanilla%20HTML%2FCSS%2FJS)-19f0c2?style=flat-square&labelColor=0b1017)
![DSP Engine](https://img.shields.io/badge/Audio%20DSP-Web%20Audio%20API%20%7C%2060fps-ffb627?style=flat-square&labelColor=0b1017)
![PDF Export](https://img.shields.io/badge/Report%20Export-Offline%20PDF%201.4%20%7C%20MD%20%7C%20JSON-4aa8ff?style=flat-square&labelColor=0b1017)
![Platforms](https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%2010%2F11%20%7C%20Linux-57d996?style=flat-square&labelColor=0b1017)
![Author](https://img.shields.io/badge/Author-Neil%20(@neilshare)-ff7a1a?style=flat-square&labelColor=0b1017)
![License](https://img.shields.io/badge/License-MIT-8d9bad?style=flat-square&labelColor=0b1017)

**[简体中文](#-项目简介) · [English Documentation](#-english-documentation) · [Standalone English README (README.en.md)](./README.en.md)**

---

# Part I · 中文完整文档

## 1. 项目简介

**RT-20200** 是一款基于纯原生 HTML5 / CSS3 / JavaScript 构建的**零依赖本地实时音频环境监测与声纹诊断工作台**。设计灵感源自 Rohde & Schwarz / Brüel & Kjær 精密声学分析仪与工业示波器美学，面向办公室噪声排查、机房/设备异响诊断、居家低频嗡鸣定位与声学教学演示等场景。

- **100% 本地实时运算，隐私零上传**：全部音频采集、FFT 频谱变换、时域统计、声源推断及报告生成均在浏览器本地完成，不向任何外部服务器发送音频或数据。
- **零构建工具，开箱即用**：无需 npm 安装、无需打包编译、无需后端服务，通过极简本地 HTTP 服务（Windows 提供一键启动脚本 [start-windows.bat](./start-windows.bat)）即可调用本机内置麦克风或外接音频采集设备。
- **精密仪器交互体验**：耦合对数示波舱、动态主频游标尺、256 色 RGBA 瀑布图查找表、严格等宽 `tabular-nums` 遥测读数，告别高频刷新时的数字抖动。

---

## 2. 系统信号处理架构

```mermaid
flowchart LR
    A["硬件输入 / 标定测试源<br/>Web Audio API + getUserMedia"] --> B["AnalyserNode 实时采样<br/>FFT 2048 / 4096 / 8192"]
    B --> C["DSP 特征提取引擎<br/>dsp-analyzer.js"]
    C --> D["时域与频域统计<br/>RMS / Peak / Crest / L90 / 7频段"]
    C --> E["抛物线插值主峰定位<br/>Top-4 Peaks + 显著度 + 谐波"]
    C --> F["主频区间与五维声纹<br/>f_low–f_high / SFM / 调制 / 脉冲率"]
    D --> G["启发式声源推断引擎<br/>source-classifier.js"]
    E --> G
    F --> G
    G --> H["9类声源连续评分与置信度<br/>依据链 + 不确定性边界说明"]
    G --> I["SessionAggregator 会话聚合<br/>Leq / Lmax / L90 / 时间线 / 占比"]
    C --> J["耦合对数示波舱 (60fps)<br/>RTA + 游标尺 + 瀑布图"]
    I --> K["零依赖离线多格式导出<br/>A4 PDF 1.4 / Markdown / JSON"]
```

---

## 3. 核心功能详解

### 3.1 多源音频采集与「原生测量」模式（`js/audio-engine.js`）
- **自动设备枚举与跨平台分类**：自动读取本机所有 `audioinput` 设备并实时监听热插拔（`devicechange`），按命名规则自动标注：
  - `内置麦克风`：MacBook / iMac / Built-in / Windows `麦克风阵列` / `Microphone Array` / `Intel Smart Sound` 等。
  - `外接设备`：USB 麦克风、USB Audio CODEC、蓝牙耳机、外置声卡（Scarlett / Rode / Shure 等）。
  - `虚拟路由`：macOS `BlackHole` / `Soundflower` / `Loopback`、Windows `立体声混音 (Stereo Mix)` / `VB-Audio` / `Voicemeeter` / `NVIDIA Broadcast` / `OBS` 等。
- **采集运行中热切换**：无需停止采集或刷新页面，即可在设备、信号源与模式间平滑切换。
- **原生测量模式（Raw Measurement Mode，默认开启）**：显式关闭浏览器内置的 `autoGainControl`（自动增益）、`noiseSuppression`（降噪）与 `echoCancellation`（回声消除），防止稳态环境噪声、工频嗡鸣与风扇气流被 WebRTC 语音算法误滤除。
- **6 种内置实时合成「标定测试源」**（无需麦克风即可自检验证算法与演示）：
  1. `50Hz 工频电磁嗡鸣`：50 Hz 基频 + 100 / 150 / 250 Hz 谐波簇。
  2. `空调通风稳态宽频噪声`：低中频滚降粉红噪声 + 118 Hz 轻微叶片音调。
  3. `人声交谈共振峰模拟`：动态基频滑音 + 三共振峰滤波器（620 / 1380 / 2550 Hz）+ 约 3.8 Hz 音节包络调制与呼吸停顿。
  4. `键盘敲击办公瞬态`：安静底噪叠加 1.9–6 kHz 短促宽频敲击瞬态与低频键帽冲击。
  5. `3.6kHz 高频机械/电子啸叫`：带微幅频率颤音的 3,650 Hz 尖锐窄带正弦音调及 7,300 Hz 二次谐波。
  6. `室外低频交通车流轰鸣`：26–210 Hz 棕噪声滤波与 0.16 Hz 慢速过车起伏。

### 3.2 CH-01 耦合对数示波舱（`js/visualizers.js`）
三块 Canvas 共享完全一致的 `20 Hz – 20 kHz` 对数横轴坐标（统一左右内边距 `54 px / 18 px`）：
- **RTA 实时频谱图**：
  - 高频段（多 FFT bin 落入单像素）采用**最大值聚合**，防止 3.6 kHz 等尖锐窄带啸叫在屏幕像素间漏画。
  - 低频段（单 FFT bin 横跨多像素）采用**线性插值**，消除阶梯锯齿感。
  - 支持 **Peak-Hold 峰值保持轨迹**（可开关、可手动清峰值）、**`L90` 本底噪声参考虚线**、以及带**防重叠避让算法**的 **Top-3 主峰气泡标注**。
- **蚀刻式动态主频游标尺（核心视觉锚点）**：根据 48 个 1/6 倍频程子带动态锁定当前主能量频率区间 `[f_low, f_high]`，琥珀色卡尺括号实时滑动并向频谱图与瀑布图上下投射纵向基准虚线。
- **时频能量瀑布图（Waterfall）**：预计算 256 级 RGBA 科学伪彩色查找表（`#040608 → #0c1d3d → #008f8c → #19f0c2 → #ffb627 → #fff2d6`），`NOW` 位于顶部向下滚动历史轨迹，窗口缩放时自动保留已有瀑布图像。
- **联动悬停十字光标**：鼠标在频谱或瀑布图任意位置移动时，两图同步显示纵向频率准星并实时输出光标处的精确 `Hz | dB`。

### 3.3 CH-02 音量动态与 CH-03 七频段能量 / 抛物线插值主峰（`js/dsp-analyzer.js`）
- **音量与动态监测**：
  - 实时显示 `RMS (dBFS)`、相对估算声级 `dB SPL*`、**32 段三色硬件电平表**（含峰值白线保持指示）。
  - 四项核心动态指标：`瞬时峰值 Peak (dBFS)`、`波峰因数 Crest (dB)`、`本底噪声 L90 (dBFS)`、`声场稳态指数 (%)`，以及响度状态徽章（低噪静谧 / 正常动态 / 高声级 / 过载预警）。
- **七频段能量分布**：按功率域实时聚合 `极低频 (20–60)`、`低频 (60–250)`、`中低频 (250–500)`、`中频 (500–2k)`、`中高频 (2k–4k)`、`高频 (4k–8k)`、`极高频 (8k–20k)`，高亮当前能量最强频段并实时校验总能量百分比（`100%`）。
- **Top-4 主要频率峰值**：使用二次抛物线插值计算亚 bin 级精确频率；基于 ±1/3 倍频程邻域中位数计算**局部显著度（Prominence dB）**；自动识别相对于主峰的 **2×–7× 整数倍谐波** 与 `0.5×` 基频候选。同时提供全局最大值兜底字段 `maxSpectralPeak`，即便极安静环境下亦无空值或 `NaN`。

### 3.4 ID-01 智能声源推断与五维声纹特征（`js/source-classifier.js`）
- **主能量频率范围诊断条**：实时显示主能量区间 `f_low – f_high`、有效带宽 `Δf`、能量集中度 `%` 与频谱形态标签（窄带谐波簇 / 窄带单频音调 / 宽频瞬态冲击 / 中频语谱调制 / 低频滚降稳态 / 白/宽频噪声 / 静谧本底）。
- **五维实时声纹向量**：`谱平坦度 SFM`、`窄带谐波度`、`时域稳态性`、`瞬态脉冲率 (次/秒)`、`语音包络调制 (2–8 Hz)`。
- **9 类环境声源连续评分与 EMA 平滑**：涵盖 *极安静本底*、*工频电磁嗡鸣*、*空调/通风风扇*、*低频交通车流*、*人声交谈*、*键盘/办公瞬态*、*突发撞击*、*高频机械/电子啸叫*、*宽频混合声*，输出：
  - 主要可能来源与 **置信度（`25%–95%`，分高/中/低置信）**。
  - **并发/背景叠加声源**提示（当第二候选权重接近主候选时触发）。
  - **量化判断依据链**：动态嵌入当前实测的 Hz、dB、%、脉冲率与稳态指数数值。
  - **不确定性与测量边界说明**：按实时信噪比、窗口收敛进度、低频结构传导歧义、原生测量开关状态与单麦无方位（DoA）限制动态生成风险提示。

### 3.5 SUM-01 综合分析汇总与离线多格式导出（`js/pdf-exporter.js`）
- **会话级统计聚合**：能量积分等效连续声级 `Leq (dBFS / 估算 SPL)`、会话极值 `Lmax`、环境本底 `L90`、有效帧数与累计时长、声环境四级评级（`优良静谧` / `常规稳态` / `活跃干扰` / `高噪预警`）、**主导声源时长占比堆叠条**、自动合成**综合诊断结论文字**与节流去重后的**声学事件时间线**。
- **冻结检视态（`FROZEN`）**：点击「停止采集」后立即释放麦克风硬件占用（关闭系统麦克风隐私指示灯），同时完整保留当前所有频谱、瀑布图、诊断与汇总数据供核查与导出。
- **三种一键导出格式**：
  1. **导出 PDF 分析报告（零依赖离线 PDF 1.4）**：在浏览器端直接渲染高分辨率 A4 报告画布（`1488 × 2105 px`）并封装为带精确 `xref` 表的标准 PDF 1.4 二进制文件（`/DCTDecode`），无 CDN、无弹窗、跨平台中文清晰无乱码。报告包含：
     - **当前最大峰值**（频谱主峰 `dB`、瞬时峰值 `dBFS`、会话极值 `Lmax`）
     - **峰值对应频率**（精确 `Hz/kHz`、所属频段与局部显著度）
     - **当前频率区间**（`f_low – f_high`、有效带宽 `Δf` 与能量集中度）
     - 当前 `RMS` 与会话 `Leq`、本底 `L90` 与稳态指数、声源推断置信度与评级
     - 耦合示波舱高清快照（频谱图 + 游标尺 + 瀑布图）
     - TOP-4 主峰明细表、七频段能量分布图、简要分析摘要、量化依据与不确定性说明。
  2. **复制诊断报告 (Markdown)**：一键复制结构化 Markdown 报告到剪贴板。
  3. **导出 JSON 快照**：下载包含完整 `currentSnapshot`、频段、主峰、声源构成与时间线的结构化 JSON 文件。

### 3.6 可调 DSP 控制机架
- **分析窗口预设**：`瞬态快响 1.0s · FFT 2048`、`标准均衡 3.0s · FFT 4096`（默认）、`稳态精析 8.0s · FFT 8192`。
- **精细连续调节**：积分时间窗口 `0.8s – 10.0s`、频谱平滑系数 `0.15 – 0.92`、灵敏度增益 `-20.0 dB` 至 `+36.0 dB`（默认 `+6.0 dB`，**双击滑块一键归零 `0.0 dB`**）。

---

## 4. 快速开始

### Windows 10 / 11
直接双击项目根目录的 **[start-windows.bat](./start-windows.bat)**（纯 ASCII + CRLF 批处理脚本），脚本会自动探测 `py -3`、`python` 或 `npx http-server`，在 `http://127.0.0.1:8765/` 启动本地服务并自动打开默认浏览器（无运行环境时会回退直接打开 `index.html`）。

### macOS / Linux
在项目目录启动任意静态 HTTP 服务后打开 `http://127.0.0.1:8765/`：

```bash
# Python 3
python3 -m http.server 8765 --bind 127.0.0.1

# 或使用 Node.js
npx http-server -a 127.0.0.1 -p 8765 -c-1
```

> 建议通过 `http://127.0.0.1:8765` 或 `http://localhost` 访问（满足浏览器安全上下文要求，确保正常授权麦克风与读取完整设备名称）。若仅使用 `[标定测试源]` 自检体验，直接双击打开 `index.html` 亦可运行。

---

## 5. 目录结构

```text
acoustic-telemetry-workbench/
├── index.html              # 工作台主页面语义化结构
├── start-windows.bat       # Windows 10/11 一键启动脚本 (ASCII + CRLF)
├── css/
│   └── workbench.css       # 精密示波器深色样式系统、暗色下拉菜单与响应式断点
├── js/
│   ├── audio-engine.js     # 设备枚举分类 (macOS/Windows)、原生测量与 6 种标定测试源
│   ├── dsp-analyzer.js     # FFT / 时域 DSP 引擎、主峰插值、主频区间与声纹特征提取
│   ├── source-classifier.js# 9 类环境声源推断、依据/不确定性生成与会话统计聚合
│   ├── visualizers.js      # 耦合对数 RTA 频谱、动态游标尺与 256 色瀑布图渲染器
│   ├── pdf-exporter.js     # 零依赖离线 A4 PDF 1.4 报告生成器
│   └── app.js              # 主控制器：事件绑定、60fps 渲染循环与 10Hz DOM 节流更新
├── README.md               # 中英双语说明文档（本文件）
├── README.en.md            # Standalone English README
├── LICENSE                 # MIT 开源协议 (Copyright 2026 Neil)
└── .gitignore              # Git 忽略规则
```

---

## 6. 跨平台与测量注意事项

- **浏览器支持**：推荐最新版的 Google Chrome、Microsoft Edge (Chromium) 或 Mozilla Firefox / Safari。
- **Windows 系统权限与音效**：请在「Windows 设置 → 隐私和安全性 → 麦克风」中允许浏览器访问；真实测量稳态噪声时建议关闭系统输入设备中的「音频增强 / 降噪」，并保持工作台内「原生测量」处于开启状态。
- **离线字体回退**：无外网环境下，macOS 自动回退至 `DIN Alternate / SF Mono / PingFang SC`，Windows 自动回退至 `Bahnschrift / Cascadia Mono / Consolas / Microsoft YaHei UI`。
- **关于 `dB SPL` 参考估算**：界面及 PDF 报告中的 `dB SPL*` 基于常见消费级麦克风灵敏度（`≈94 dB SPL @ -6 dBFS` 叠加当前灵敏度增益修正）估算，未经计量级声级计校准，**不可替代法定声学计量仪器**。

---

## 7. 作者与协议

- **作者 / Author**：**Neil** ([@neilshare](https://github.com/neilshare))
- **开源协议 / License**：[MIT License](./LICENSE) — Copyright (c) 2026 Neil

---
---

# Part II · English Documentation

## Overview

**RT-20200** is a **zero-dependency, local-first real-time audio environment monitoring and spectral diagnostics workbench** built with vanilla HTML5, CSS3, and JavaScript. Inspired by Rohde & Schwarz / Brüel & Kjær acoustic analyzers and industrial oscilloscope instrumentation, it is designed for office noise audits, HVAC/machine anomaly troubleshooting, low-frequency hum localization, and interactive acoustics demos.

- **100% Local Processing & Zero Data Upload**: All microphone capture, FFT transforms, time-domain statistics, heuristic source inference, and PDF/Markdown/JSON report generation execute locally in the browser.
- **No Build Step Required**: No npm install, no bundler, no backend server needed. Serve statically over `127.0.0.1` (includes a one-click [start-windows.bat](./start-windows.bat) launcher for Windows 10/11).
- **Instrument-Grade Craft**: Coupled logarithmic scopes, gliding amber frequency calipers, a precomputed 256-entry RGBA waterfall colormap, and strict `tabular-nums` alignment across all live telemetry readouts.

---

## Key Features

### 1. Multi-Source Audio Capture & Raw Measurement Mode (`js/audio-engine.js`)
- **Cross-Platform Device Enumeration & Classification**: Live `devicechange` monitoring with automatic labeling for built-in mics (macOS `Built-in` / `MacBook`, Windows `Microphone Array` / `Intel Smart Sound`), external USB interfaces/mics (`USB Audio CODEC`, headsets, field interfaces), and virtual loopback routers (`BlackHole`, `Loopback`, `Stereo Mix`, `VB-Audio`, `Voicemeeter`, `NVIDIA Broadcast`, `OBS`).
- **Hot-Switching While Live**: Switch input devices, raw measurement toggle, or calibration presets seamlessly without stopping capture.
- **Raw Measurement Mode (Enabled by Default)**: Disables browser `autoGainControl`, `noiseSuppression`, and `echoCancellation` so steady ambient noise, mains hum, and HVAC airflow are not attenuated by WebRTC voice processing.
- **6 Built-In Calibration Test Signals**: Self-test and demo generators routed through the exact same `AnalyserNode` (`50Hz Mains Hum`, `Steady HVAC Airflow`, `Speech Formant Cadence`, `Office Keyboard Transients`, `3.6kHz High-Freq Whine`, `Low-Freq Traffic Rumble`).

### 2. CH-01 Coupled Logarithmic Scope Bay (`js/visualizers.js`)
Three canvases locked pixel-for-pixel to a shared `20 Hz – 20 kHz` logarithmic horizontal axis:
- **Real-Time Spectrum Analyzer (RTA)**: Uses **max-hold bin aggregation** at mid/high frequencies so sharp narrowband tones never vanish between pixels, and **linear interpolation** at low frequencies for smooth curves. Includes optional Peak-Hold trace, `L90` noise-floor reference line, and collision-avoiding Top-3 peak callout pins.
- **Etched Frequency Caliper Rail**: Dynamically clamps the dominant energy interval `[f_low, f_high]` computed from 48 1/6-octave sub-bands and projects vertical reference hairlines through both the spectrum and waterfall history.
- **Time-Frequency Energy Waterfall**: Uses a precomputed 256-color RGBA lookup table with `NOW` pinned at the top scrolling downward; preserves spectrogram history across viewport resizes.
- **Linked Crosshair Telemetry**: Synchronized vertical cursor across both scopes with live `Hz | dB` readout.

### 3. CH-02 Volume & Dynamics / CH-03 7-Band Energy & Parabolic Peaks (`js/dsp-analyzer.js`)
- **Volume & Dynamics**: Large tabular `RMS (dBFS)`, relative `dB SPL*` estimate, 32-segment tri-zone hardware meter with peak tick, `Peak (dBFS)`, `Crest Factor (dB)`, `L90 Noise Floor`, and `Stationarity Index (%)`.
- **7-Band Energy Distribution**: Real-time power-domain share (`%`) and level (`dB`) across `Sub (20–60)`, `Low (60–250)`, `Low-Mid (250–500)`, `Mid (500–2k)`, `High-Mid (2k–4k)`, `High (4k–8k)`, and `Ultra (8k–20k)`.
- **Parabolic-Interpolated Top-4 Peaks**: Sub-bin quadratic peak interpolation, ±1/3-octave local prominence (`dB`), automatic `2×–7×` harmonic tagging relative to P1, and a guaranteed `maxSpectralPeak` fallback even during near-silence.

### 4. ID-01 5D Acoustic Fingerprint & 9-Archetype Source Inference (`js/source-classifier.js`)
- **5D Live Fingerprint Vector**: Spectral Flatness (`SFM`), Narrowband Harmonicity, Temporal Stationarity, Transient Pulse Rate (`/s`), and `2–8 Hz` Syllabic Modulation Depth.
- **Heuristic Source Inference**: Smooth EMA-scored membership across 9 archetypes (*Quiet Floor*, *Mains Hum*, *HVAC / Fan*, *Low-Freq Traffic*, *Human Speech*, *Keyboard / Office Transients*, *Impulsive Impact*, *High-Freq Whine*, *Broadband / Mixed*) with confidence (`25%–95%`), co-existing secondary source detection, dynamic quantitative **evidence bullets**, and context-sensitive **uncertainty disclosures**.

### 5. SUM-01 Session Summary & Offline Multi-Format Export (`js/pdf-exporter.js`)
- **Session Aggregation & Freeze State**: Energetic `Leq`, session `Lmax`, `L90`, duration, environmental grade badge, stacked source time-share bar, auto-synthesized executive diagnostic summary, and event timeline. Stopping capture enters `FROZEN` mode—releasing the microphone immediately while preserving all visuals and report data.
- **Zero-Dependency Offline PDF 1.4 Report**: Generates a standards-compliant A4 PDF directly in the browser (high-res Canvas → `/DCTDecode` JPEG XObject with exact byte-offset `xref` table, zero CDN requests, crisp CJK rendering on macOS & Windows). Includes:
  - **Current Maximum Peak** (spectral P1 `dB`, instantaneous `dBFS`, and session `Lmax dBFS`)
  - **Peak Frequency** (`Hz / kHz`, band label, and local prominence)
  - **Current Dominant Frequency Range** (`f_low – f_high`, bandwidth `Δf`, concentration `%`)
  - Embedded RTA + Caliper + Waterfall snapshot, Top-4 peaks table, 7-band energy chart, brief analytical summary, evidence chain, and uncertainty notes.
- **Also Included**: One-click **Copy Markdown Report** and **Export JSON Snapshot**.

### 6. Configurable DSP Control Rack
- Window presets: `Fast 1.0s · FFT 2048`, `Balanced 3.0s · FFT 4096` (default), `Steady 8.0s · FFT 8192`.
- Continuous controls: Integration window (`0.8s – 10.0s`), spectral smoothing (`0.15 – 0.92`), and sensitivity gain trim (`-20 dB` to `+36 dB`, double-click resets to `0.0 dB`).

---

## Quick Start

### Windows 10 / 11
Double-click **[start-windows.bat](./start-windows.bat)** to auto-detect `py -3`, `python`, or `npx http-server`, launch a local server at `http://127.0.0.1:8765/`, and open your browser (falls back to `index.html` if neither Python nor Node is installed).

### macOS / Linux
```bash
python3 -m http.server 8765 --bind 127.0.0.1
# or
npx http-server -a 127.0.0.1 -p 8765 -c-1
```

Then open `http://127.0.0.1:8765/` in Chrome, Edge, Firefox, or Safari.

---

## Platform & Measurement Notes
- **Secure Context**: Microphone access (`getUserMedia`) requires `http://127.0.0.1`, `http://localhost`, or `HTTPS`. Calibration test presets work offline even without mic permission.
- **Windows Audio Enhancements**: For accurate steady-state noise measurement, disable OS-level audio enhancements/noise suppression in *Windows Settings → Sound → Input device properties* and keep **Raw Measurement Mode** enabled in the workbench.
- **Uncalibrated SPL Disclaimer**: `dB SPL*` values are relative estimates derived from typical consumer microphone sensitivity (`≈94 dB SPL @ -6 dBFS`, gain-adjusted) and are **not** a substitute for a calibrated Class 1/2 sound level meter.

---

## Author & License
- **Author**: **Neil** ([@neilshare](https://github.com/neilshare))
- **License**: [MIT License](./LICENSE) — Copyright (c) 2026 Neil
