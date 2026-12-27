/* =====================================================================
   Coupled Logarithmic Scope Visualizers
   Locks RTA Spectrum, Etched Frequency Caliper Rail, and Time-Frequency
   Energy Waterfall to identical horizontal log coordinates (20Hz-20kHz).
   Uses max-hold bin aggregation for narrow high-freq tones and linear
   interpolation for low-freq curves, plus a precomputed 256-entry RGBA LUT.
   ===================================================================== */
(function (root) {
  "use strict";

  const AW = (root.AcousticWorkbench = root.AcousticWorkbench || {});

  const MIN_FREQ = 20;
  const MAX_FREQ = 20000;
  const LOG_MIN = Math.log10(MIN_FREQ);
  const LOG_MAX = Math.log10(MAX_FREQ);
  const LOG_SPAN = LOG_MAX - LOG_MIN;

  const MIN_DB = -105;
  const MAX_DB = 0;
  const DB_SPAN = MAX_DB - MIN_DB;

  const PAD_LEFT = 54;
  const PAD_RIGHT = 18;
  const SPEC_PAD_TOP = 18;
  const SPEC_PAD_BOTTOM = 8;

  const FREQ_TICKS = [20, 30, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  const DB_TICKS = [0, -20, -40, -60, -80, -100];

  function freqToX(freq, plotW) {
    const f = Math.max(MIN_FREQ, Math.min(MAX_FREQ, freq));
    return PAD_LEFT + ((Math.log10(f) - LOG_MIN) / LOG_SPAN) * plotW;
  }

  function xToFreq(x, plotW) {
    const norm = Math.max(0, Math.min(1, (x - PAD_LEFT) / Math.max(1, plotW)));
    return Math.pow(10, LOG_MIN + norm * LOG_SPAN);
  }

  function dbToY(db, plotH) {
    const clamped = Math.max(MIN_DB, Math.min(MAX_DB, db));
    const norm = (clamped - MIN_DB) / DB_SPAN;
    return SPEC_PAD_TOP + (1 - norm) * plotH;
  }

  function yToDb(y, plotH) {
    const norm = 1 - (y - SPEC_PAD_TOP) / Math.max(1, plotH);
    return Math.max(MIN_DB, Math.min(MAX_DB, MIN_DB + norm * DB_SPAN));
  }

  function fmtTick(hz) {
    return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
  }

  // Precompute 256-entry RGBA lookup table for Waterfall energy mapping
  function buildColorLut() {
    const stops = [
      { t: 0.0, r: 4, g: 6, b: 8 },
      { t: 0.22, r: 12, g: 29, b: 61 },
      { t: 0.44, r: 0, g: 143, b: 140 },
      { t: 0.66, r: 25, g: 240, b: 194 },
      { t: 0.86, r: 255, g: 182, b: 39 },
      { t: 1.0, r: 255, g: 242, b: 214 }
    ];
    const lut = new Uint8ClampedArray(256 * 4);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let s0 = stops[0];
      let s1 = stops[stops.length - 1];
      for (let j = 0; j < stops.length - 1; j++) {
        if (t >= stops[j].t && t <= stops[j + 1].t) {
          s0 = stops[j];
          s1 = stops[j + 1];
          break;
        }
      }
      const local = s1.t === s0.t ? 0 : (t - s0.t) / (s1.t - s0.t);
      const idx = i * 4;
      lut[idx] = Math.round(s0.r + (s1.r - s0.r) * local);
      lut[idx + 1] = Math.round(s0.g + (s1.g - s0.g) * local);
      lut[idx + 2] = Math.round(s0.b + (s1.b - s0.b) * local);
      lut[idx + 3] = 255;
    }
    return lut;
  }

  // Max-hold bin aggregation when multiple FFT bins fall inside 1 pixel,
  // linear interpolation when 1 FFT bin spans multiple pixels.
  function sampleColumnDb(freqArr, px, plotW, binWidth) {
    const f0 = xToFreq(PAD_LEFT + px, plotW);
    const f1 = xToFreq(PAD_LEFT + px + 1, plotW);
    const maxBin = freqArr.length - 1;
    const bStartF = f0 / binWidth;
    const bEndF = f1 / binWidth;
    const b0 = Math.max(0, Math.min(maxBin, Math.floor(bStartF)));
    const b1 = Math.max(0, Math.min(maxBin, Math.ceil(bEndF)));

    if (b1 - b0 <= 1) {
      // Smooth linear interpolation in low frequencies
      const midF = (f0 + f1) * 0.5;
      const exact = midF / binWidth;
      const idxL = Math.max(0, Math.min(maxBin, Math.floor(exact)));
      const idxR = Math.min(maxBin, idxL + 1);
      const frac = Math.max(0, Math.min(1, exact - idxL));
      return freqArr[idxL] * (1 - frac) + freqArr[idxR] * frac;
    }

    // Max-hold in mid/high frequencies so narrowband tones never vanish
    let peak = -110;
    for (let k = b0; k <= b1; k++) {
      if (freqArr[k] > peak) peak = freqArr[k];
    }
    return peak;
  }

  class ScopeVisualizers {
    constructor(spectrumCanvas, caliperCanvas, waterfallCanvas, onCursorMove) {
      this.specCanvas = spectrumCanvas;
      this.calCanvas = caliperCanvas;
      this.wfCanvas = waterfallCanvas;

      this.specCtx = spectrumCanvas.getContext("2d");
      this.calCtx = caliperCanvas.getContext("2d");
      this.wfCtx = waterfallCanvas.getContext("2d");

      this.onCursorMove = onCursorMove || null;
      this.lut = buildColorLut();

      // Offscreen waterfall raster buffer in CSS pixels for crisp persistent scrolling
      this.wfBuffer = document.createElement("canvas");
      this.wfBufCtx = this.wfBuffer.getContext("2d");
      this.wfRowImage = null;

      this.specW = 600;
      this.specH = 238;
      this.calW = 600;
      this.calH = 36;
      this.wfW = 600;
      this.wfH = 224;
      this.dpr = Math.min(2, root.devicePixelRatio || 1);

      this.hoverX = null;
      this.hoverY = null;
      this.hoverSource = null;

      this.lastFeatures = null;
      this._bindResize();
      this._bindPointer();
      this.resizeAll();
      this.renderIdle();
    }

    _bindResize() {
      if (typeof ResizeObserver === "function") {
        this.resizeObserver = new ResizeObserver(() => {
          this.resizeAll();
          if (this.lastFeatures) {
            this.renderSpectrumAndCaliper(this.lastFeatures, this.lastPeakHoldEnabled !== false);
            this._blitWaterfall(this.lastFeatures);
          } else {
            this.renderIdle();
          }
        });
        this.resizeObserver.observe(this.specCanvas.parentElement);
        this.resizeObserver.observe(this.wfCanvas.parentElement);
      } else {
        root.addEventListener("resize", () => this.resizeAll());
      }
    }

    _bindPointer() {
      const handleMove = (canvas, kind) => (ev) => {
        const rect = canvas.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        const y = ev.clientY - rect.top;
        this.hoverX = x;
        this.hoverY = y;
        this.hoverSource = kind;

        const plotW = Math.max(1, this.specW - PAD_LEFT - PAD_RIGHT);
        if (x >= PAD_LEFT && x <= PAD_LEFT + plotW) {
          const hz = xToFreq(x, plotW);
          let db = null;
          if (kind === "spectrum") {
            const plotH = Math.max(1, this.specH - SPEC_PAD_TOP - SPEC_PAD_BOTTOM);
            db = yToDb(y, plotH);
          } else if (this.lastFeatures) {
            const bw = this.lastFeatures.sampleRate / this.lastFeatures.fftSize;
            const bin = Math.max(
              0,
              Math.min(this.lastFeatures.freqDb.length - 1, Math.round(hz / bw))
            );
            db = this.lastFeatures.freqDb[bin];
          }
          if (this.onCursorMove) this.onCursorMove(hz, db);
        } else if (this.onCursorMove) {
          this.onCursorMove(null, null);
        }
        if (this.lastFeatures) {
          this.renderSpectrumAndCaliper(this.lastFeatures, this.lastPeakHoldEnabled !== false);
          this._blitWaterfall(this.lastFeatures);
        }
      };

      const handleLeave = () => {
        this.hoverX = null;
        this.hoverY = null;
        this.hoverSource = null;
        if (this.onCursorMove) this.onCursorMove(null, null);
        if (this.lastFeatures) {
          this.renderSpectrumAndCaliper(this.lastFeatures, this.lastPeakHoldEnabled !== false);
          this._blitWaterfall(this.lastFeatures);
        }
      };

      this.specCanvas.addEventListener("mousemove", handleMove(this.specCanvas, "spectrum"));
      this.wfCanvas.addEventListener("mousemove", handleMove(this.wfCanvas, "waterfall"));
      this.specCanvas.addEventListener("mouseleave", handleLeave);
      this.wfCanvas.addEventListener("mouseleave", handleLeave);
    }

    resizeAll() {
      this.dpr = Math.min(2, root.devicePixelRatio || 1);

      const sRect = this.specCanvas.parentElement.getBoundingClientRect();
      const cRect = this.calCanvas.parentElement.getBoundingClientRect();
      const wRect = this.wfCanvas.parentElement.getBoundingClientRect();

      const sw = Math.max(280, Math.round(sRect.width));
      const sh = Math.max(140, Math.round(sRect.height));
      const cw = sw;
      const ch = Math.max(30, Math.round(cRect.height));
      const ww = sw;
      const wh = Math.max(140, Math.round(wRect.height));

      if (this.specCanvas.width !== Math.round(sw * this.dpr) || this.specCanvas.height !== Math.round(sh * this.dpr)) {
        this.specCanvas.width = Math.round(sw * this.dpr);
        this.specCanvas.height = Math.round(sh * this.dpr);
        this.specW = sw;
        this.specH = sh;
      }

      if (this.calCanvas.width !== Math.round(cw * this.dpr) || this.calCanvas.height !== Math.round(ch * this.dpr)) {
        this.calCanvas.width = Math.round(cw * this.dpr);
        this.calCanvas.height = Math.round(ch * this.dpr);
        this.calW = cw;
        this.calH = ch;
      }

      const newWfPlotW = Math.max(100, ww - PAD_LEFT - PAD_RIGHT);
      if (this.wfCanvas.width !== Math.round(ww * this.dpr) || this.wfCanvas.height !== Math.round(wh * this.dpr)) {
        // Preserve existing waterfall image across resizes
        let snapshot = null;
        if (this.wfBuffer.width > 0 && this.wfBuffer.height > 0) {
          snapshot = document.createElement("canvas");
          snapshot.width = this.wfBuffer.width;
          snapshot.height = this.wfBuffer.height;
          snapshot.getContext("2d").drawImage(this.wfBuffer, 0, 0);
        }

        this.wfCanvas.width = Math.round(ww * this.dpr);
        this.wfCanvas.height = Math.round(wh * this.dpr);
        this.wfW = ww;
        this.wfH = wh;

        this.wfBuffer.width = newWfPlotW;
        this.wfBuffer.height = wh;
        this.wfBufCtx.fillStyle = "#040608";
        this.wfBufCtx.fillRect(0, 0, newWfPlotW, wh);
        if (snapshot) {
          this.wfBufCtx.drawImage(snapshot, 0, 0, newWfPlotW, wh);
        }
        this.wfRowImage = this.wfBufCtx.createImageData(newWfPlotW, 1);
      }
    }

    clearWaterfall() {
      this.wfBufCtx.fillStyle = "#040608";
      this.wfBufCtx.fillRect(0, 0, this.wfBuffer.width, this.wfBuffer.height);
      this.lastFeatures = null;
      this.renderIdle();
    }

    renderIdle() {
      const sCtx = this.specCtx;
      sCtx.save();
      sCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this._drawSpectrumBackdrop(sCtx);
      const plotW = this.specW - PAD_LEFT - PAD_RIGHT;
      sCtx.fillStyle = "rgba(141, 155, 173, 0.55)";
      sCtx.font = "500 12px 'JetBrains Mono', 'Cascadia Mono', 'Consolas', monospace";
      sCtx.textAlign = "center";
      sCtx.fillText(
        "STANDBY // 点击「开始采集」启动麦克风实时监测，或切换标定测试源",
        PAD_LEFT + plotW * 0.5,
        this.specH * 0.5 + 4
      );
      sCtx.restore();

      this._drawCaliper(null);
      this._blitWaterfall(null);
    }

    renderFrame(features, peakHoldEnabled, shouldAdvanceWaterfall) {
      this.lastFeatures = features;
      this.lastPeakHoldEnabled = peakHoldEnabled;
      this.renderSpectrumAndCaliper(features, peakHoldEnabled);
      if (shouldAdvanceWaterfall) {
        this._pushWaterfallRow(features);
      }
      this._blitWaterfall(features);
    }

    _drawSpectrumBackdrop(ctx) {
      const w = this.specW;
      const h = this.specH;
      const plotW = w - PAD_LEFT - PAD_RIGHT;
      const plotH = h - SPEC_PAD_TOP - SPEC_PAD_BOTTOM;

      ctx.fillStyle = "#040608";
      ctx.fillRect(0, 0, w, h);

      // Horizontal dB grid
      ctx.lineWidth = 1;
      ctx.font = "10px 'JetBrains Mono', 'Cascadia Mono', 'Consolas', monospace";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (const db of DB_TICKS) {
        const y = Math.round(dbToY(db, plotH)) + 0.5;
        ctx.strokeStyle = db === -60 ? "rgba(25, 240, 194, 0.14)" : "rgba(214, 226, 240, 0.06)";
        ctx.beginPath();
        ctx.moveTo(PAD_LEFT, y);
        ctx.lineTo(PAD_LEFT + plotW, y);
        ctx.stroke();

        ctx.fillStyle = "rgba(141, 155, 173, 0.62)";
        ctx.fillText(`${db}`, PAD_LEFT - 7, y);
      }

      // Vertical log-frequency grid
      for (const f of FREQ_TICKS) {
        const x = Math.round(freqToX(f, plotW)) + 0.5;
        ctx.strokeStyle = f === 100 || f === 1000 || f === 10000
          ? "rgba(214, 226, 240, 0.11)"
          : "rgba(214, 226, 240, 0.045)";
        ctx.beginPath();
        ctx.moveTo(x, SPEC_PAD_TOP);
        ctx.lineTo(x, SPEC_PAD_TOP + plotH);
        ctx.stroke();
      }
    }

    renderSpectrumAndCaliper(f, peakHoldEnabled) {
      const ctx = this.specCtx;
      const w = this.specW;
      const h = this.specH;
      const plotW = Math.max(1, w - PAD_LEFT - PAD_RIGHT);
      const plotH = Math.max(1, h - SPEC_PAD_TOP - SPEC_PAD_BOTTOM);
      const binWidth = f.sampleRate / f.fftSize;

      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this._drawSpectrumBackdrop(ctx);

      // Highlight dominant frequency interval [f_low, f_high]
      const domX0 = freqToX(f.dominantRange.lowHz, plotW);
      const domX1 = freqToX(f.dominantRange.highHz, plotW);
      const bandGrad = ctx.createLinearGradient(0, SPEC_PAD_TOP, 0, SPEC_PAD_TOP + plotH);
      bandGrad.addColorStop(0, "rgba(255, 122, 26, 0.14)");
      bandGrad.addColorStop(1, "rgba(255, 122, 26, 0.03)");
      ctx.fillStyle = bandGrad;
      ctx.fillRect(domX0, SPEC_PAD_TOP, Math.max(2, domX1 - domX0), plotH);

      // Caliper vertical hairlines projecting into Spectrum
      ctx.strokeStyle = "rgba(255, 182, 39, 0.45)";
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(domX0) + 0.5, SPEC_PAD_TOP);
      ctx.lineTo(Math.round(domX0) + 0.5, SPEC_PAD_TOP + plotH);
      ctx.moveTo(Math.round(domX1) + 0.5, SPEC_PAD_TOP);
      ctx.lineTo(Math.round(domX1) + 0.5, SPEC_PAD_TOP + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      // L90 Noise Floor Reference Line
      if (Number.isFinite(f.l90Db) && f.l90Db > MIN_DB + 2) {
        const floorY = dbToY(f.l90Db, plotH);
        ctx.strokeStyle = "rgba(74, 168, 255, 0.36)";
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(PAD_LEFT, floorY);
        ctx.lineTo(PAD_LEFT + plotW, floorY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "rgba(130, 196, 255, 0.72)";
        ctx.font = "9.5px 'JetBrains Mono', 'Cascadia Mono', 'Consolas', monospace";
        ctx.textAlign = "right";
        ctx.fillText(`L90 ${f.l90Db.toFixed(0)}`, PAD_LEFT + plotW - 4, floorY - 7);
      }

      // Peak-Hold Trace (if enabled)
      if (peakHoldEnabled && f.peakHoldDb) {
        ctx.strokeStyle = "rgba(255, 182, 39, 0.58)";
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        for (let px = 0; px < plotW; px++) {
          const db = sampleColumnDb(f.peakHoldDb, px, plotW, binWidth);
          const x = PAD_LEFT + px;
          const y = dbToY(db, plotH);
          if (px === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // Live Spectrum Fill + Phosphor Trace
      const specFill = ctx.createLinearGradient(0, SPEC_PAD_TOP, 0, SPEC_PAD_TOP + plotH);
      specFill.addColorStop(0, "rgba(25, 240, 194, 0.36)");
      specFill.addColorStop(0.55, "rgba(25, 240, 194, 0.12)");
      specFill.addColorStop(1, "rgba(0, 143, 140, 0.02)");

      ctx.beginPath();
      ctx.moveTo(PAD_LEFT, SPEC_PAD_TOP + plotH);
      for (let px = 0; px < plotW; px++) {
        const db = sampleColumnDb(f.freqDb, px, plotW, binWidth);
        ctx.lineTo(PAD_LEFT + px, dbToY(db, plotH));
      }
      ctx.lineTo(PAD_LEFT + plotW - 1, SPEC_PAD_TOP + plotH);
      ctx.closePath();
      ctx.fillStyle = specFill;
      ctx.fill();

      ctx.beginPath();
      for (let px = 0; px < plotW; px++) {
        const db = sampleColumnDb(f.freqDb, px, plotW, binWidth);
        const x = PAD_LEFT + px;
        const y = dbToY(db, plotH);
        if (px === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = "#19f0c2";
      ctx.lineWidth = 1.65;
      ctx.shadowColor = "rgba(25, 240, 194, 0.45)";
      ctx.shadowBlur = 6;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Top-3 Peak Callout Pins (with simple bounding-box collision avoidance)
      const topPeaks = (f.peaks || []).slice(0, 3);
      const placedBoxes = [];
      for (let i = 0; i < topPeaks.length; i++) {
        const pk = topPeaks[i];
        const px = freqToX(pk.freq, plotW);
        const py = dbToY(pk.db, plotH);
        const isP1 = i === 0;
        const color = isP1 ? "#ffb627" : "#eaf0f6";

        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(px, py, isP1 ? 3.5 : 2.6, 0, Math.PI * 2);
        ctx.fill();

        const label = `P${pk.rank} ${pk.freq >= 1000 ? (pk.freq / 1000).toFixed(2) + "k" : pk.freq.toFixed(0)}`;
        ctx.font = "600 9.5px 'JetBrains Mono', 'Cascadia Mono', 'Consolas', monospace";
        const tw = ctx.measureText(label).width;
        const boxW = tw + 6;
        const boxH = 13;
        const boxX = Math.max(PAD_LEFT + 2, Math.min(PAD_LEFT + plotW - boxW - 2, px - boxW * 0.5));
        let boxY = Math.max(SPEC_PAD_TOP + 2, py - 21);

        // Shift upward if overlapping a previously placed callout badge
        for (let attempt = 0; attempt < 3; attempt++) {
          const hit = placedBoxes.some(
            (b) => boxX < b.x + b.w + 3 && boxX + boxW + 3 > b.x && boxY < b.y + b.h + 2 && boxY + boxH + 2 > b.y
          );
          if (!hit) break;
          boxY = Math.max(SPEC_PAD_TOP + 2, boxY - (boxH + 3));
        }
        placedBoxes.push({ x: boxX, y: boxY, w: boxW, h: boxH });

        ctx.fillStyle = "rgba(4, 6, 8, 0.84)";
        ctx.fillRect(boxX, boxY, boxW, boxH);
        ctx.strokeStyle = isP1 ? "rgba(255, 182, 39, 0.65)" : "rgba(214, 226, 240, 0.3)";
        ctx.lineWidth = 0.8;
        ctx.strokeRect(boxX, boxY, boxW, boxH);
        ctx.fillStyle = color;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(label, boxX + 3, boxY + 6.5);
      }

      // Hover Crosshair
      if (this.hoverX !== null && this.hoverX >= PAD_LEFT && this.hoverX <= PAD_LEFT + plotW) {
        const hx = Math.round(this.hoverX) + 0.5;
        ctx.strokeStyle = "rgba(234, 240, 246, 0.35)";
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, SPEC_PAD_TOP);
        ctx.lineTo(hx, SPEC_PAD_TOP + plotH);
        if (this.hoverSource === "spectrum" && this.hoverY >= SPEC_PAD_TOP && this.hoverY <= SPEC_PAD_TOP + plotH) {
          const hy = Math.round(this.hoverY) + 0.5;
          ctx.moveTo(PAD_LEFT, hy);
          ctx.lineTo(PAD_LEFT + plotW, hy);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.restore();

      // Update coupled caliper rail
      this._drawCaliper(f);
    }

    _drawCaliper(f) {
      const ctx = this.calCtx;
      const w = this.calW;
      const h = this.calH;
      const plotW = Math.max(1, w - PAD_LEFT - PAD_RIGHT);

      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Base rail plate
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, "#0f151d");
      bg.addColorStop(1, "#090d12");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Left plate tag
      ctx.fillStyle = "rgba(141, 155, 173, 0.72)";
      ctx.font = "600 9px 'JetBrains Mono', 'Cascadia Mono', 'Consolas', monospace";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText("Hz LOG", PAD_LEFT - 7, h * 0.5);

      // Frequency ruler ticks
      ctx.strokeStyle = "rgba(214, 226, 240, 0.28)";
      ctx.lineWidth = 1;
      ctx.font = "9.5px 'JetBrains Mono', 'Cascadia Mono', 'Consolas', monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";

      for (const freq of FREQ_TICKS) {
        const x = Math.round(freqToX(freq, plotW)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 7);
        ctx.moveTo(x, h - 5);
        ctx.lineTo(x, h);
        ctx.stroke();

        ctx.fillStyle = freq === 100 || freq === 1000 || freq === 10000
          ? "rgba(234, 240, 246, 0.85)"
          : "rgba(141, 155, 173, 0.68)";
        ctx.fillText(fmtTick(freq), x, h - 7);
      }

      // Dynamic Amber Caliper Brackets clamping [f_low, f_high]
      if (f && f.dominantRange) {
        const x0 = freqToX(f.dominantRange.lowHz, plotW);
        const x1 = freqToX(f.dominantRange.highHz, plotW);
        const spanW = Math.max(8, x1 - x0);

        // Glowing translucent band bar
        ctx.fillStyle = "rgba(255, 122, 26, 0.22)";
        ctx.fillRect(x0, 2, spanW, 13);

        // Top & bottom rail line
        ctx.strokeStyle = "#ffb627";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x0, 8.5);
        ctx.lineTo(x0 + spanW, 8.5);
        ctx.stroke();

        // Left & right machined caliper jaws
        ctx.fillStyle = "#ff7a1a";
        ctx.fillRect(x0 - 1.5, 0, 3, 17);
        ctx.fillRect(x0 + spanW - 1.5, 0, 3, 17);

        // Centered band label inside rail if wide enough
        const label = `${AW.fmtHz(f.dominantRange.lowHz)} – ${AW.fmtHz(f.dominantRange.highHz)}`;
        ctx.font = "600 9px 'JetBrains Mono', 'Cascadia Mono', 'Consolas', monospace";
        const tw = ctx.measureText(label).width;
        if (spanW >= tw + 12) {
          ctx.fillStyle = "#090d12";
          ctx.fillRect(x0 + spanW * 0.5 - tw * 0.5 - 3, 2.5, tw + 6, 12);
          ctx.fillStyle = "#ffb627";
          ctx.textBaseline = "middle";
          ctx.fillText(label, x0 + spanW * 0.5, 8.5);
        }
      }

      ctx.restore();
    }

    _pushWaterfallRow(f) {
      const plotW = this.wfBuffer.width;
      const plotH = this.wfBuffer.height;
      const binWidth = f.sampleRate / f.fftSize;

      // Scroll existing spectrogram downward by 1 pixel (NOW stays at top)
      this.wfBufCtx.drawImage(this.wfBuffer, 0, 0, plotW, plotH - 1, 0, 1, plotW, plotH - 1);

      const data = this.wfRowImage.data;
      const lut = this.lut;
      for (let px = 0; px < plotW; px++) {
        const db = sampleColumnDb(f.freqDb, px, plotW, binWidth);
        // Slightly boost contrast so environmental floors & tones stand out vividly
        const norm = Math.max(0, Math.min(1, (db - (MIN_DB + 5)) / (DB_SPAN - 12)));
        const idx = Math.round(norm * 255) * 4;
        const p = px * 4;
        data[p] = lut[idx];
        data[p + 1] = lut[idx + 1];
        data[p + 2] = lut[idx + 2];
        data[p + 3] = 255;
      }
      this.wfBufCtx.putImageData(this.wfRowImage, 0, 0);
    }

    _blitWaterfall(f) {
      const ctx = this.wfCtx;
      const w = this.wfW;
      const h = this.wfH;
      const plotW = Math.max(1, w - PAD_LEFT - PAD_RIGHT);

      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      // Left/right gutters
      ctx.fillStyle = "#040608";
      ctx.fillRect(0, 0, w, h);

      // Blit scrolling spectrogram buffer aligned pixel-for-pixel with spectrum plot
      ctx.drawImage(this.wfBuffer, PAD_LEFT, 0, plotW, h);

      // Time axis ticks on left gutter (~60px per ~2s depending on frame rate)
      ctx.font = "9.5px 'JetBrains Mono', 'Cascadia Mono', 'Consolas', monospace";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      const rows = [
        { y: 12, label: "NOW" },
        { y: Math.round(h * 0.25), label: "-25%" },
        { y: Math.round(h * 0.5), label: "-50%" },
        { y: Math.round(h * 0.75), label: "-75%" },
        { y: h - 10, label: "OLD" }
      ];
      for (const r of rows) {
        ctx.fillStyle = r.label === "NOW" ? "rgba(25, 240, 194, 0.85)" : "rgba(141, 155, 173, 0.56)";
        ctx.fillText(r.label, PAD_LEFT - 7, r.y);
      }

      // Faint log-frequency grid lines overlay
      ctx.lineWidth = 1;
      for (const freq of [100, 1000, 10000]) {
        const x = Math.round(freqToX(freq, plotW)) + 0.5;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }

      // Coupled caliper hairlines projected straight down across waterfall
      if (f && f.dominantRange) {
        const domX0 = Math.round(freqToX(f.dominantRange.lowHz, plotW)) + 0.5;
        const domX1 = Math.round(freqToX(f.dominantRange.highHz, plotW)) + 0.5;
        ctx.strokeStyle = "rgba(255, 182, 39, 0.36)";
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(domX0, 0);
        ctx.lineTo(domX0, h);
        ctx.moveTo(domX1, 0);
        ctx.lineTo(domX1, h);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Hover crosshair aligned across both scopes
      if (this.hoverX !== null && this.hoverX >= PAD_LEFT && this.hoverX <= PAD_LEFT + plotW) {
        const hx = Math.round(this.hoverX) + 0.5;
        ctx.strokeStyle = "rgba(234, 240, 246, 0.34)";
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, 0);
        ctx.lineTo(hx, h);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.restore();
    }
  }

  AW.ScopeVisualizers = ScopeVisualizers;
})(window);
