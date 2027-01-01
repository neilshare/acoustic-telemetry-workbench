/* =====================================================================
   RT-20200 Workbench Application Controller
   Wires UI controls, AudioEngine, DSPAnalyzer, SourceClassifier,
   SessionAggregator, and ScopeVisualizers with throttled DOM updates
   for rock-solid 60fps Canvas performance.
   ===================================================================== */
(function (root) {
  "use strict";

  const AW = root.AcousticWorkbench;

  const WINDOW_PRESETS = {
    fast: { sec: 1.0, fftSize: 2048, smoothing: 0.42 },
    balanced: { sec: 3.0, fftSize: 4096, smoothing: 0.68 },
    steady: { sec: 8.0, fftSize: 8192, smoothing: 0.82 }
  };

  const METER_SEGMENTS = 32;

  function $(id) {
    return document.getElementById(id);
  }

  function formatClock(sec) {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
  }

  function formatErrorMessage(err) {
    if (!err) return "未知音频错误";
    if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
      return "麦克风权限已被拒绝。请在浏览器地址栏允许麦克风访问后重试，或切换至「[标定测试源]」进行功能体验。";
    }
    if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
      return "未检测到可用的音频输入设备，请检查麦克风或外接声卡连接状态。";
    }
    if (err.name === "NotReadableError" || err.name === "TrackStartError") {
      return "音频输入设备正被其他应用占用或无法读取，请关闭占用程序或更换输入设备。";
    }
    return err.message || String(err);
  }

  class WorkbenchApp {
    constructor() {
      this.audio = new AW.AudioEngine();
      this.dsp = new AW.DSPAnalyzer();
      this.classifier = new AW.SourceClassifier();
      this.aggregator = new AW.SessionAggregator();

      this.freqBuffer = null;
      this.timeBuffer = null;
      this.rafId = null;
      this.lastDomUpdateMs = 0;
      this.lastWaterfallMs = 0;
      this.lastFeatures = null;
      this.lastInference = null;
      this.lastUncertaintyKey = "";
      this.lastEvidenceKey = "";
      this.lastEvidenceUpdateMs = 0;
      this.lastDeviceInfo = { label: "待机", categoryLabel: "待授权设备" };
      this.state = "standby"; // standby | live | cal | frozen

      this.dom = this._collectDom();
      this._buildStaticWidgets();

      this.visualizers = new AW.ScopeVisualizers(
        this.dom.spectrumCanvas,
        this.dom.caliperCanvas,
        this.dom.waterfallCanvas,
        (hz, db) => this._updateCursorReadout(hz, db)
      );

      this._bindEvents();
      this._syncWindowUi();
      this._syncSensitivityUi();

      this.audio.onDevicesChange = (devices) => this._renderDeviceOptions(devices);
      this.audio.initDeviceListener();
      this.audio.refreshDevices();
    }

    _collectDom() {
      return {
        statusBadge: $("statusBadge"),
        statusText: $("statusText"),
        sessionClock: $("sessionClock"),
        sampleRateReadout: $("sampleRateReadout"),
        fftSizeReadout: $("fftSizeReadout"),
        toggleCaptureBtn: $("toggleCaptureBtn"),
        toggleCaptureLabel: $("toggleCaptureLabel"),
        resetSessionBtn: $("resetSessionBtn"),
        sourceModeSelect: $("sourceModeSelect"),
        deviceControlGroup: $("deviceControlGroup"),
        deviceSelect: $("deviceSelect"),
        deviceCategoryBadge: $("deviceCategoryBadge"),
        refreshDevicesBtn: $("refreshDevicesBtn"),
        rawModeToggle: $("rawModeToggle"),
        windowPresetSelect: $("windowPresetSelect"),
        windowSlider: $("windowSlider"),
        windowReadout: $("windowReadout"),
        smoothingSlider: $("smoothingSlider"),
        smoothingReadout: $("smoothingReadout"),
        sensitivitySlider: $("sensitivitySlider"),
        sensitivityReadout: $("sensitivityReadout"),
        alertBanner: $("alertBanner"),
        alertBannerText: $("alertBannerText"),
        dismissAlertBtn: $("dismissAlertBtn"),
        spectrumCanvas: $("spectrumCanvas"),
        caliperCanvas: $("caliperCanvas"),
        waterfallCanvas: $("waterfallCanvas"),
        scopeDominantRange: $("scopeDominantRange"),
        peakHoldToggle: $("peakHoldToggle"),
        clearPeakHoldBtn: $("clearPeakHoldBtn"),
        cursorTelemetry: $("cursorTelemetry"),
        loudnessStatusBadge: $("loudnessStatusBadge"),
        rmsDbfsValue: $("rmsDbfsValue"),
        splEstimateValue: $("splEstimateValue"),
        segmentedMeter: $("segmentedMeter"),
        meterPeakTick: $("meterPeakTick"),
        peakDbfsValue: $("peakDbfsValue"),
        crestFactorValue: $("crestFactorValue"),
        noiseFloorValue: $("noiseFloorValue"),
        stationarityValue: $("stationarityValue"),
        bandEnergySum: $("bandEnergySum"),
        bandDistributionList: $("bandDistributionList"),
        topPeaksBody: $("topPeaksBody"),
        windowMaturityTag: $("windowMaturityTag"),
        infPrimaryRange: $("infPrimaryRange"),
        infBandwidth: $("infBandwidth"),
        infConcentration: $("infConcentration"),
        infSpectralType: $("infSpectralType"),
        hypothesisCard: $("hypothesisCard"),
        infSourceTitle: $("infSourceTitle"),
        infConfBadge: $("infConfBadge"),
        infConfPct: $("infConfPct"),
        infConfTier: $("infConfTier"),
        infConfBar: $("infConfBar"),
        infSecondarySource: $("infSecondarySource"),
        fpSfmVal: $("fpSfmVal"),
        fpSfmBar: $("fpSfmBar"),
        fpHarmVal: $("fpHarmVal"),
        fpHarmBar: $("fpHarmBar"),
        fpStatVal: $("fpStatVal"),
        fpStatBar: $("fpStatBar"),
        fpTransVal: $("fpTransVal"),
        fpTransBar: $("fpTransBar"),
        fpSpeechVal: $("fpSpeechVal"),
        fpSpeechBar: $("fpSpeechBar"),
        evidenceList: $("evidenceList"),
        uncertaintyLevelTag: $("uncertaintyLevelTag"),
        uncertaintyList: $("uncertaintyList"),
        envGradeBadge: $("envGradeBadge"),
        sumLeq: $("sumLeq"),
        sumLeqSpl: $("sumLeqSpl"),
        sumLmax: $("sumLmax"),
        sumL90: $("sumL90"),
        sumDuration: $("sumDuration"),
        sumSampleCount: $("sumSampleCount"),
        sumClusterRange: $("sumClusterRange"),
        compositionStackedBar: $("compositionStackedBar"),
        compositionLegend: $("compositionLegend"),
        summaryNarrative: $("summaryNarrative"),
        eventTimeline: $("eventTimeline"),
        copyReportBtn: $("copyReportBtn"),
        exportJsonBtn: $("exportJsonBtn"),
        exportPdfBtn: $("exportPdfBtn")
      };
    }

    _buildStaticWidgets() {
      // Build 32 LED meter segments
      const meterFrag = document.createDocumentFragment();
      this.meterSegments = [];
      for (let i = 0; i < METER_SEGMENTS; i++) {
        const seg = document.createElement("div");
        seg.className = "meter-seg";
        meterFrag.appendChild(seg);
        this.meterSegments.push(seg);
      }
      this.dom.segmentedMeter.appendChild(meterFrag);

      // Build 7-band energy rows
      const bandFrag = document.createDocumentFragment();
      this.bandRowRefs = [];
      for (const b of AW.BAND_DEFS) {
        const row = document.createElement("div");
        row.className = "band-row";
        row.innerHTML = `
          <div class="band-name-col">
            <span class="band-cn">${b.name}</span>
            <span class="band-hz">${b.range}</span>
          </div>
          <div class="band-track"><div class="band-fill"></div></div>
          <span class="band-pct tabular">--%</span>
          <span class="band-db tabular">-- dB</span>
        `;
        bandFrag.appendChild(row);
        this.bandRowRefs.push({
          row,
          fill: row.querySelector(".band-fill"),
          pct: row.querySelector(".band-pct"),
          db: row.querySelector(".band-db")
        });
      }
      this.dom.bandDistributionList.appendChild(bandFrag);
    }

    _bindEvents() {
      this.dom.toggleCaptureBtn.addEventListener("click", () => {
        if (this.audio.isRunning) {
          this.stopCapture();
        } else {
          this.startCapture();
        }
      });

      this.dom.resetSessionBtn.addEventListener("click", () => this.resetSession());
      this.dom.dismissAlertBtn.addEventListener("click", () => this._hideAlert());
      this.dom.refreshDevicesBtn.addEventListener("click", () => this.audio.refreshDevices());

      // Source mode hot-switch
      this.dom.sourceModeSelect.addEventListener("change", () => {
        const mode = this.dom.sourceModeSelect.value;
        const isCal = mode.startsWith("cal:");
        this.dom.deviceSelect.disabled = isCal;
        this.dom.rawModeToggle.disabled = isCal;
        if (isCal) {
          this._setCategoryBadge({ label: "标定测试源", tagClass: "tag-amber" });
        } else {
          const selected = this.audio.devices.find((d) => d.deviceId === this.dom.deviceSelect.value);
          this._setCategoryBadge(selected ? selected.category : { label: "待授权设备", tagClass: "tag-neutral" });
        }
        if (this.audio.isRunning) {
          this.startCapture();
        }
      });

      // Device hot-switch
      this.dom.deviceSelect.addEventListener("change", () => {
        const selected = this.audio.devices.find((d) => d.deviceId === this.dom.deviceSelect.value);
        if (selected) this._setCategoryBadge(selected.category);
        if (this.audio.isRunning && this.dom.sourceModeSelect.value === "hardware") {
          this.startCapture();
        }
      });

      // Raw measurement mode hot-toggle
      this.dom.rawModeToggle.addEventListener("change", () => {
        if (this.audio.isRunning && this.dom.sourceModeSelect.value === "hardware") {
          this.startCapture();
        }
      });

      // Analysis window preset
      this.dom.windowPresetSelect.addEventListener("change", () => {
        const key = this.dom.windowPresetSelect.value;
        const p = WINDOW_PRESETS[key];
        if (!p) return;
        this.dom.windowSlider.value = String(p.sec);
        this.dom.smoothingSlider.value = String(p.smoothing);
        this.dsp.setWindowSec(p.sec);
        this.audio.setFftSize(p.fftSize);
        this.audio.setSmoothing(p.smoothing);
        this._allocateDspBuffers();
        this._syncWindowUi();
      });

      this.dom.windowSlider.addEventListener("input", () => {
        this.dsp.setWindowSec(Number(this.dom.windowSlider.value));
        this._syncWindowUi();
      });

      this.dom.smoothingSlider.addEventListener("input", () => {
        const sm = Number(this.dom.smoothingSlider.value);
        this.audio.setSmoothing(sm);
        this.dom.smoothingReadout.textContent = sm.toFixed(2);
      });

      // Sensitivity slider (+ double-click reset to 0 dB)
      this.dom.sensitivitySlider.addEventListener("input", () => {
        this.dsp.setSensitivityDb(Number(this.dom.sensitivitySlider.value));
        this._syncSensitivityUi();
      });
      this.dom.sensitivitySlider.addEventListener("dblclick", () => {
        this.dom.sensitivitySlider.value = "0";
        this.dsp.setSensitivityDb(0);
        this._syncSensitivityUi();
      });

      // Peak-hold controls
      this.dom.peakHoldToggle.addEventListener("change", () => {
        this.dsp.peakHoldEnabled = this.dom.peakHoldToggle.checked;
        if (!this.dsp.peakHoldEnabled) this.dsp.clearPeakHold();
      });
      this.dom.clearPeakHoldBtn.addEventListener("click", () => {
        this.dsp.clearPeakHold();
        if (this.lastFeatures) {
          this.visualizers.renderSpectrumAndCaliper(this.lastFeatures, this.dsp.peakHoldEnabled);
        }
      });

      // Export actions
      this.dom.exportPdfBtn.addEventListener("click", () => this._exportPdfReport());
      this.dom.copyReportBtn.addEventListener("click", () => this._copyMarkdownReport());
      this.dom.exportJsonBtn.addEventListener("click", () => this._exportJsonSnapshot());
    }

    _syncWindowUi() {
      const sec = Number(this.dom.windowSlider.value);
      const fft = this.audio.getFftSize();
      const sm = Number(this.dom.smoothingSlider.value);
      this.dom.windowReadout.textContent = `${sec.toFixed(1)}s · ${fft}`;
      this.dom.fftSizeReadout.textContent = String(fft);
      this.dom.smoothingReadout.textContent = sm.toFixed(2);
    }

    _syncSensitivityUi() {
      const db = Number(this.dom.sensitivitySlider.value);
      const sign = db > 0 ? "+" : "";
      this.dom.sensitivityReadout.textContent = `${sign}${db.toFixed(1)} dB`;
    }

    _allocateDspBuffers() {
      const binCount = this.audio.getFrequencyBinCount();
      const fftSize = this.audio.getFftSize();
      this.freqBuffer = new Float32Array(binCount);
      this.timeBuffer = new Float32Array(fftSize);
      this.freqBuffer.fill(-110);
    }

    _renderDeviceOptions(devices) {
      const sel = this.dom.deviceSelect;
      const prevVal = sel.value || this.audio.activeDeviceId;
      sel.innerHTML = "";

      if (!devices.length) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "默认音频输入设备 (开始采集后读取完整名称)";
        sel.appendChild(opt);
        return;
      }

      devices.forEach((d) => {
        const opt = document.createElement("option");
        opt.value = d.deviceId;
        opt.textContent = d.hasLabel ? `[${d.category.label}] ${d.label}` : d.label;
        sel.appendChild(opt);
      });

      if (prevVal && devices.some((d) => d.deviceId === prevVal)) {
        sel.value = prevVal;
      } else if (this.audio.activeDeviceId && devices.some((d) => d.deviceId === this.audio.activeDeviceId)) {
        sel.value = this.audio.activeDeviceId;
      }

      if (!this.dom.sourceModeSelect.value.startsWith("cal:")) {
        const chosen = devices.find((d) => d.deviceId === sel.value) || devices[0];
        if (chosen) this._setCategoryBadge(chosen.category);
      }
    }

    _setCategoryBadge(cat) {
      const el = this.dom.deviceCategoryBadge;
      el.className = `mini-tag ${cat.tagClass || "tag-neutral"}`;
      el.textContent = cat.label || "未知";
    }

    _setStatus(mode) {
      this.state = mode;
      const badge = this.dom.statusBadge;
      const text = this.dom.statusText;
      badge.className = "status-badge";
      if (mode === "live") {
        badge.classList.add("is-live");
        text.textContent = "采集中 LIVE CAPTURE";
      } else if (mode === "cal") {
        badge.classList.add("is-cal");
        text.textContent = "标定源 CALIBRATION";
      } else if (mode === "frozen") {
        badge.classList.add("is-frozen");
        text.textContent = "已冻结 FROZEN";
      } else {
        badge.classList.add("is-standby");
        text.textContent = "待机 STANDBY";
      }

      const running = mode === "live" || mode === "cal";
      this.dom.toggleCaptureBtn.classList.toggle("is-running", running);
      this.dom.toggleCaptureBtn.setAttribute("aria-pressed", String(running));
      this.dom.toggleCaptureLabel.textContent = running ? "停止采集" : "开始采集";
    }

    _showAlert(msg) {
      this.dom.alertBannerText.textContent = msg;
      this.dom.alertBanner.classList.remove("hidden");
    }

    _hideAlert() {
      this.dom.alertBanner.classList.add("hidden");
    }

    _updateCursorReadout(hz, db) {
      if (hz === null) {
        this.dom.cursorTelemetry.textContent = "光标: --- Hz | --- dB";
        return;
      }
      const fStr = hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${hz.toFixed(0)} Hz`;
      const dbStr = db !== null && Number.isFinite(db) ? `${db.toFixed(1)} dB` : "--- dB";
      this.dom.cursorTelemetry.textContent = `光标: ${fStr} | ${dbStr}`;
    }

    async startCapture() {
      this._hideAlert();
      const sourceMode = this.dom.sourceModeSelect.value;
      const deviceId = this.dom.deviceSelect.value;
      const rawMode = this.dom.rawModeToggle.checked;

      // Apply current window settings cleanly before opening
      this.dsp.setWindowSec(Number(this.dom.windowSlider.value));
      this.dsp.setSensitivityDb(Number(this.dom.sensitivitySlider.value));

      try {
        const info = await this.audio.startCapture({ sourceMode, deviceId, rawMode });
        this._allocateDspBuffers();
        this.dsp.prevMagNorm = null;
        this.classifier.reset();
        this.aggregator.lastTickMs = performance.now();

        this.lastDeviceInfo = {
          label: info.deviceLabel,
          categoryLabel: info.category.label,
          mode: info.mode,
          rawMode
        };
        this._setCategoryBadge(info.category);
        this.dom.sampleRateReadout.textContent = `${(info.sampleRate / 1000).toFixed(1)} kHz`;
        this.dom.fftSizeReadout.textContent = String(this.audio.getFftSize());
        this._setStatus(info.mode.startsWith("cal:") ? "cal" : "live");

        if (this.rafId === null) {
          this.lastDomUpdateMs = 0;
          this.lastWaterfallMs = 0;
          this.rafId = requestAnimationFrame((ts) => this._loop(ts));
        }
      } catch (err) {
        this._showAlert(formatErrorMessage(err));
        this._setStatus(this.aggregator.frameCount > 0 ? "frozen" : "standby");
      }
    }

    stopCapture() {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.audio.stopCapture();
      // Preserve last visualizers and sync DOM one final time so scope caliper & readouts match!
      this._setStatus(this.aggregator.frameCount > 0 ? "frozen" : "standby");
      if (this.lastFeatures && this.lastInference) {
        this._updateTelemetryDom(this.lastFeatures, this.lastInference, true);
        this._updateSummaryDom(this.aggregator.getSummary(this.lastFeatures, this.lastInference, this.lastDeviceInfo));
      }
    }

    resetSession() {
      this.dsp.reset();
      this.classifier.reset();
      this.aggregator.reset();
      this.lastFeatures = null;
      this.lastInference = null;
      this.lastUncertaintyKey = "";
      this.lastEvidenceKey = "";
      this.lastEvidenceUpdateMs = 0;
      this.visualizers.clearWaterfall();
      this.dom.sessionClock.textContent = "00:00.0";
      this.dom.scopeDominantRange.textContent = "--- – --- Hz";
      this.dom.rmsDbfsValue.textContent = "-∞";
      this.dom.splEstimateValue.textContent = "--.-";
      this.dom.peakDbfsValue.textContent = "--.- dBFS";
      this.dom.crestFactorValue.textContent = "--.- dB";
      this.dom.noiseFloorValue.textContent = "--.- dBFS";
      this.dom.stationarityValue.textContent = "-- %";
      this.dom.loudnessStatusBadge.className = "mini-tag tag-neutral";
      this.dom.loudnessStatusBadge.textContent = this.audio.isRunning ? "分析中" : "待采集";
      this.meterSegments.forEach((s) => (s.className = "meter-seg"));
      this.dom.meterPeakTick.style.left = "0%";
      this.dom.topPeaksBody.innerHTML = '<tr><td colspan="5" class="table-empty">等待采集数据…</td></tr>';
      this.dom.bandEnergySum.textContent = "总能量 --%";
      this.bandRowRefs.forEach((ref) => {
        ref.row.classList.remove("is-dominant");
        ref.fill.style.width = "0%";
        ref.pct.textContent = "--%";
        ref.db.textContent = "-- dB";
      });
      this.dom.infSourceTitle.textContent = "待机中 · 等待采集环境音频";
      this.dom.infConfPct.textContent = "--%";
      this.dom.infConfTier.textContent = "待评估";
      this.dom.infConfBar.style.width = "0%";
      this.dom.envGradeBadge.className = "mini-tag tag-neutral";
      this.dom.envGradeBadge.textContent = "未评级";
      this.dom.sumLeq.textContent = "--.- dB";
      this.dom.sumLeqSpl.textContent = "≈ -- SPL";
      this.dom.sumLmax.textContent = "--.- dB";
      this.dom.sumL90.textContent = "--.- dB";
      this.dom.sumDuration.textContent = "0.0 s";
      this.dom.sumSampleCount.textContent = "0 帧";
      this.dom.sumClusterRange.textContent = "主频聚类: ---";
      this.dom.compositionStackedBar.innerHTML = '<div class="stacked-empty"></div>';
      this.dom.compositionLegend.innerHTML = "";
      this.dom.summaryNarrative.textContent = "会话已重置。继续采集后将重新汇总环境声级、主导声源比例与结论。";
      this.dom.eventTimeline.innerHTML = '<li class="timeline-empty">暂无状态切换记录</li>';
      if (!this.audio.isRunning) {
        this._setStatus("standby");
      } else {
        this.aggregator.lastTickMs = performance.now();
      }
    }

    _loop(nowMs) {
      if (!this.audio.isRunning) {
        this.rafId = null;
        return;
      }

      const ok = this.audio.pullFrames(this.freqBuffer, this.timeBuffer);
      if (ok) {
        const features = this.dsp.analyze(
          this.freqBuffer,
          this.timeBuffer,
          this.audio.getSampleRate(),
          this.audio.getFftSize(),
          nowMs
        );
        const isCal = this.dom.sourceModeSelect.value.startsWith("cal:");
        const inference = this.classifier.classify(features, {
          rawMode: this.dom.rawModeToggle.checked,
          isCalibration: isCal
        });
        this.aggregator.update(features, inference, nowMs);

        this.lastFeatures = features;
        this.lastInference = inference;

        // Smooth waterfall scroll at ~30 rows/sec so ~7.5 seconds of history remain readable
        const advanceWf = nowMs - this.lastWaterfallMs >= 32;
        if (advanceWf) this.lastWaterfallMs = nowMs;

        this.visualizers.renderFrame(features, this.dsp.peakHoldEnabled, advanceWf);

        // Throttle DOM telemetry updates to ~10 Hz (100 ms) for crisp readability & zero layout thrash
        if (nowMs - this.lastDomUpdateMs >= 100) {
          this.lastDomUpdateMs = nowMs;
          this._updateTelemetryDom(features, inference);
          const summary = this.aggregator.getSummary(features, inference, this.lastDeviceInfo);
          this._updateSummaryDom(summary);
        }
      }

      this.rafId = requestAnimationFrame((ts) => this._loop(ts));
    }

    _updateTelemetryDom(f, inf, forceProseSync) {
      // Session clock & scope dominant range
      this.dom.sessionClock.textContent = formatClock(this.aggregator.totalDurationSec);
      const domText = `${AW.fmtHz(f.dominantRange.lowHz)} – ${AW.fmtHz(f.dominantRange.highHz)}`;
      this.dom.scopeDominantRange.textContent = domText;

      // Volume & Dynamics
      this.dom.rmsDbfsValue.textContent = f.rmsDbfs <= -108 ? "-∞" : f.rmsDbfs.toFixed(1);
      this.dom.splEstimateValue.textContent = f.splEstimate.toFixed(1);
      this.dom.peakDbfsValue.textContent = `${f.peakDbfs.toFixed(1)} dBFS`;
      this.dom.crestFactorValue.textContent = `${f.crestDb.toFixed(1)} dB`;
      this.dom.noiseFloorValue.textContent = `${f.l90Db.toFixed(1)} dBFS`;
      this.dom.stationarityValue.textContent = `${f.stationarityPct} %`;

      // Loudness status pill
      const loudBadge = this.dom.loudnessStatusBadge;
      if (f.rmsDbfs > -12) {
        loudBadge.className = "mini-tag tag-crimson";
        loudBadge.textContent = "过载预警";
      } else if (f.rmsDbfs > -28) {
        loudBadge.className = "mini-tag tag-amber";
        loudBadge.textContent = "高声级";
      } else if (f.rmsDbfs > -54) {
        loudBadge.className = "mini-tag tag-cyan";
        loudBadge.textContent = "正常动态";
      } else {
        loudBadge.className = "mini-tag tag-blue";
        loudBadge.textContent = "低噪静谧";
      }

      // Segmented level meter (-80 dBFS to 0 dBFS)
      const norm = Math.max(0, Math.min(1, (f.rmsDbfs + 80) / 80));
      const lit = Math.round(norm * METER_SEGMENTS);
      for (let i = 0; i < METER_SEGMENTS; i++) {
        const seg = this.meterSegments[i];
        if (i < lit) {
          seg.className =
            i >= 27 ? "meter-seg is-on-high" : i >= 20 ? "meter-seg is-on-mid" : "meter-seg is-on-low";
        } else {
          seg.className = "meter-seg";
        }
      }
      const peakNorm = Math.max(0, Math.min(1, (f.meterPeakHoldDb + 80) / 80));
      this.dom.meterPeakTick.style.left = `${(peakNorm * 100).toFixed(1)}%`;

      // 7-Band Energy Distribution
      let sumPct = 0;
      for (let i = 0; i < f.bands.length; i++) {
        const b = f.bands[i];
        sumPct += b.sharePct;
        const ref = this.bandRowRefs[i];
        ref.row.classList.toggle("is-dominant", i === f.dominantBandIdx);
        ref.fill.style.width = `${Math.min(100, b.sharePct).toFixed(1)}%`;
        ref.pct.textContent = `${b.sharePct.toFixed(1)}%`;
        ref.db.textContent = `${b.db.toFixed(0)} dB`;
      }
      this.dom.bandEnergySum.textContent = `总能量 ${Math.round(sumPct)}%`;

      // Top-4 Peaks Table
      if (!f.peaks.length) {
        this.dom.topPeaksBody.innerHTML = '<tr><td colspan="5" class="table-empty">当前未检出显著峰值</td></tr>';
      } else {
        this.dom.topPeaksBody.innerHTML = f.peaks
          .map(
            (pk, idx) => `
            <tr>
              <td><span class="peak-id-chip ${idx === 0 ? "is-p1" : ""}">P${pk.rank}</span></td>
              <td class="tabular">${pk.freq >= 1000 ? (pk.freq / 1000).toFixed(3) + " k" : pk.freq.toFixed(1)}</td>
              <td class="tabular">${pk.db.toFixed(1)}</td>
              <td>${pk.bandName}</td>
              <td>${pk.harmonicTag}</td>
            </tr>`
          )
          .join("");
      }

      // Source Inference & Fingerprint Panel
      this.dom.windowMaturityTag.textContent =
        f.windowMaturity >= 0.95 ? `窗口稳定 ${f.bufferedSec.toFixed(1)}s` : `收敛中 ${Math.round(f.windowMaturity * 100)}%`;
      this.dom.windowMaturityTag.className =
        f.windowMaturity >= 0.95 ? "mini-tag tag-cyan tabular" : "mini-tag tag-amber tabular";

      this.dom.infPrimaryRange.textContent = domText;
      this.dom.infBandwidth.textContent = AW.fmtHz(f.dominantRange.bandwidthHz);
      this.dom.infConcentration.textContent = `${f.dominantRange.concentrationPct.toFixed(0)} %`;
      this.dom.infSpectralType.textContent = f.spectralShape;

      this.dom.hypothesisCard.classList.toggle("is-alert", inf.primary.isAlert);
      this.dom.infSourceTitle.textContent = inf.primary.name;
      this.dom.infConfPct.textContent = `${inf.confidencePct}%`;
      this.dom.infConfTier.textContent = inf.confidenceTier;
      this.dom.infConfBar.style.width = `${inf.confidencePct}%`;
      this.dom.infSecondarySource.textContent = inf.secondary
        ? `${inf.secondary.name} (相对权重 ${(inf.secondary.score * 100).toFixed(0)}%)`
        : "未检测到明显并发叠加声源";

      // 5 Fingerprint Gauges
      const sfmPct = Math.round(f.spectralFlatness * 100);
      const harmPct = Math.round(f.harmonicity * 100);
      const statPct = f.stationarityPct;
      const transNorm = Math.min(100, Math.round((f.transientRate / 6.0) * 100));
      const speechPct = Math.round(f.speechModScore * 100);

      this.dom.fpSfmVal.textContent = f.spectralFlatness.toFixed(2);
      this.dom.fpSfmBar.style.width = `${sfmPct}%`;
      this.dom.fpHarmVal.textContent = `${harmPct}%`;
      this.dom.fpHarmBar.style.width = `${harmPct}%`;
      this.dom.fpStatVal.textContent = `${statPct}%`;
      this.dom.fpStatBar.style.width = `${statPct}%`;
      this.dom.fpTransVal.textContent = `${f.transientRate.toFixed(1)}/s`;
      this.dom.fpTransBar.style.width = `${transNorm}%`;
      this.dom.fpSpeechVal.textContent = `${speechPct}% (${f.syllabicRateHz.toFixed(1)}Hz)`;
      this.dom.fpSpeechBar.style.width = `${speechPct}%`;

      // Evidence list (readable 600ms cadence + diff-gated DOM writes)
      const shouldRefreshEvidence =
        forceProseSync ||
        this.lastEvidenceUpdateMs === 0 ||
        f.timestampMs - this.lastEvidenceUpdateMs >= 600;
      if (shouldRefreshEvidence) {
        this.lastEvidenceUpdateMs = f.timestampMs;
        const evKey = inf.evidence.map((ev) => `${ev.tag}:${ev.text}`).join("||");
        if (evKey !== this.lastEvidenceKey) {
          this.lastEvidenceKey = evKey;
          this.dom.evidenceList.innerHTML = inf.evidence
            .map((ev) => `<li><span class="ev-tag">[${ev.tag}]</span>${ev.text}</li>`)
            .join("");
        }
      }

      // Uncertainty list (diff-gated; only writes when latched content or tag changes)
      const uTag =
        inf.uncertaintyTag ||
        (inf.confidenceTier === "高置信度"
          ? "常规边界"
          : inf.confidenceTier === "中置信度"
          ? "存在叠加"
          : "高不确定");
      const uKey = `${uTag}|${inf.uncertainty.join("||")}`;
      if (uKey !== this.lastUncertaintyKey) {
        this.lastUncertaintyKey = uKey;
        this.dom.uncertaintyLevelTag.textContent = uTag;
        this.dom.uncertaintyList.innerHTML = inf.uncertainty.map((u) => `<li>${u}</li>`).join("");
      }
    }

    _updateSummaryDom(sum) {
      this.dom.envGradeBadge.className = `mini-tag ${sum.grade.tagClass}`;
      this.dom.envGradeBadge.textContent = sum.grade.label;
      this.dom.sumLeq.textContent = `${sum.leqDb.toFixed(1)} dB`;
      this.dom.sumLeqSpl.textContent = `≈ ${sum.leqSpl.toFixed(0)} SPL`;
      this.dom.sumLmax.textContent = `${sum.lMaxDb.toFixed(1)} dB`;
      this.dom.sumL90.textContent = `${sum.l90Db.toFixed(1)} dB`;
      this.dom.sumDuration.textContent = `${sum.totalDurationSec.toFixed(1)} s`;
      this.dom.sumSampleCount.textContent = `${sum.frameCount} 帧`;
      this.dom.sumClusterRange.textContent = `主频聚类: ${AW.fmtHz(sum.avgDominantLowHz)} – ${AW.fmtHz(
        sum.avgDominantHighHz
      )}`;

      // Composition stacked bar
      if (!sum.composition.length) {
        this.dom.compositionStackedBar.innerHTML = '<div class="stacked-empty"></div>';
        this.dom.compositionLegend.innerHTML = "";
      } else {
        this.dom.compositionStackedBar.innerHTML = sum.composition
          .map(
            (c) =>
              `<div class="stacked-seg" style="width:${c.sharePct.toFixed(1)}%;background:${c.color}" title="${c.shortName} ${c.sharePct.toFixed(1)}%"></div>`
          )
          .join("");
        this.dom.compositionLegend.innerHTML = sum.composition
          .slice(0, 5)
          .map(
            (c) =>
              `<span class="legend-item"><span class="legend-swatch" style="background:${c.color}"></span>${c.shortName} <span class="tabular">${c.sharePct.toFixed(
                0
              )}%</span></span>`
          )
          .join("");
      }

      this.dom.summaryNarrative.textContent = sum.narrative;

      if (!sum.timeline.length) {
        this.dom.eventTimeline.innerHTML = '<li class="timeline-empty">暂无状态切换记录</li>';
      } else {
        this.dom.eventTimeline.innerHTML = sum.timeline
          .map(
            (t) =>
              `<li class="timeline-item ${t.isAlert ? "is-alert" : ""}"><span class="timeline-time">${t.timeLabel}</span><span class="timeline-msg">${t.message}</span></li>`
          )
          .join("");
      }
    }

    async _copyMarkdownReport() {
      const report = this.aggregator.lastReport;
      if (!report || !report.frameCount) {
        this._showAlert("尚无分析数据可复制，请先开始采集音频。");
        return;
      }
      const md = this.aggregator.formatMarkdown(report);
      try {
        await navigator.clipboard.writeText(md);
        const orig = this.dom.copyReportBtn.textContent;
        this.dom.copyReportBtn.textContent = "已复制报告";
        setTimeout(() => (this.dom.copyReportBtn.textContent = orig), 1600);
      } catch (_) {
        // Fallback for non-secure contexts
        const ta = document.createElement("textarea");
        ta.value = md;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        const orig = this.dom.copyReportBtn.textContent;
        this.dom.copyReportBtn.textContent = "已复制报告";
        setTimeout(() => (this.dom.copyReportBtn.textContent = orig), 1600);
      }
    }

    _exportPdfReport() {
      if (!this.aggregator.frameCount) {
        this._showAlert("尚无分析数据可导出，请先开始采集音频。");
        return;
      }
      if (!AW.PdfExporter || typeof AW.PdfExporter.downloadReport !== "function") {
        this._showAlert("PDF 导出模块未加载，请刷新页面后重试。");
        return;
      }
      const report =
        this.lastFeatures && this.lastInference
          ? this.aggregator.getSummary(this.lastFeatures, this.lastInference, this.lastDeviceInfo)
          : this.aggregator.lastReport;
      if (!report || !report.frameCount) {
        this._showAlert("尚无分析数据可导出，请先开始采集音频。");
        return;
      }
      try {
        AW.PdfExporter.downloadReport(
          report,
          {
            spectrum: this.dom.spectrumCanvas,
            caliper: this.dom.caliperCanvas,
            waterfall: this.dom.waterfallCanvas
          },
          this.state
        );
        const orig = this.dom.exportPdfBtn.textContent;
        this.dom.exportPdfBtn.textContent = "已导出 PDF 报告";
        setTimeout(() => (this.dom.exportPdfBtn.textContent = orig), 1600);
      } catch (err) {
        this._showAlert(`PDF 导出失败: ${err && err.message ? err.message : String(err)}`);
      }
    }

    _exportJsonSnapshot() {
      const report = this.aggregator.lastReport;
      if (!report || !report.frameCount) {
        this._showAlert("尚无分析数据可导出，请先开始采集音频。");
        return;
      }
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      a.download = `rt20200-acoustic-report-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    root.workbenchApp = new WorkbenchApp();
  });
})(window);
