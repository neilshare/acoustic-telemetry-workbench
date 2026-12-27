/* =====================================================================
   Audio Capture & Calibration Synth Engine
   Handles getUserMedia device enumeration, hot-switching, Raw Mode,
   and realistic Web Audio calibration test signals.
   ===================================================================== */
(function (root) {
  "use strict";

  const AW = (root.AcousticWorkbench = root.AcousticWorkbench || {});

  function classifyDevice(label) {
    const text = (label || "").trim();
    if (!text) {
      return { type: "unknown", label: "待授权设备", tagClass: "tag-neutral" };
    }
    if (/blackhole|soundflower|loopback|virtual|aggregate|teams audio|zoomaudio|cable|vb-audio|stereo mix|立体声混音|voicemeeter|what u hear|nvidia broadcast|steam streaming|obs/i.test(text)) {
      return { type: "virtual", label: "虚拟路由", tagClass: "tag-blue" };
    }
    if (/built-in|internal|macbook|imac|mac mini|mac studio|内置|内建|内部麦克风|麦克风阵列|阵列麦克风|microphone array|intel.*smart sound|conexant.*internal/i.test(text)) {
      return { type: "builtin", label: "内置麦克风", tagClass: "tag-cyan" };
    }
    return { type: "external", label: "外接设备", tagClass: "tag-amber" };
  }

  function createNoiseBuffer(ctx, type, durationSec) {
    const len = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    if (type === "white") {
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      return buffer;
    }

    if (type === "pink") {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
      return buffer;
    }

    // Brown noise
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      data[i] = (lastOut + 0.02 * white) / 1.02;
      lastOut = data[i];
      data[i] *= 3.2;
    }
    return buffer;
  }

  class CalibrationSynth {
    constructor(audioCtx, destination) {
      this.ctx = audioCtx;
      this.destination = destination;
      this.nodes = [];
      this.timers = [];
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.85;
      this.master.connect(this.destination);
      this.nodes.push(this.master);
    }

    _registerNode(node) {
      this.nodes.push(node);
      return node;
    }

    _startLoopNoise(type, gainVal, filterCfg) {
      const src = this._registerNode(this.ctx.createBufferSource());
      src.buffer = createNoiseBuffer(this.ctx, type, 4.0);
      src.loop = true;

      let tail = src;
      if (filterCfg) {
        const filters = Array.isArray(filterCfg) ? filterCfg : [filterCfg];
        for (const cfg of filters) {
          const f = this._registerNode(this.ctx.createBiquadFilter());
          f.type = cfg.type;
          f.frequency.value = cfg.freq;
          if (cfg.Q !== undefined) f.Q.value = cfg.Q;
          if (cfg.gain !== undefined) f.gain.value = cfg.gain;
          tail.connect(f);
          tail = f;
        }
      }

      const g = this._registerNode(this.ctx.createGain());
      g.gain.value = gainVal;
      tail.connect(g);
      g.connect(this.master);
      src.start();
      return { src, gain: g };
    }

    _startTone(freq, gainVal, type) {
      const osc = this._registerNode(this.ctx.createOscillator());
      osc.type = type || "sine";
      osc.frequency.value = freq;
      const g = this._registerNode(this.ctx.createGain());
      g.gain.value = gainVal;
      osc.connect(g);
      g.connect(this.master);
      osc.start();
      return { osc, gain: g };
    }

    start(preset) {
      switch (preset) {
        case "hum50": {
          // 50 Hz mains fundamental + harmonic stack (100, 150, 250 Hz) + subtle floor
          this._startTone(50, 0.24, "sine");
          this._startTone(100, 0.14, "sine");
          this._startTone(150, 0.085, "sine");
          this._startTone(250, 0.032, "sine");
          this._startLoopNoise("pink", 0.014, { type: "lowpass", freq: 650 });
          break;
        }
        case "hvac": {
          // Steady broadband airflow with low-mid duct resonance + subtle 118 Hz blade tone
          this._startLoopNoise("pink", 0.34, [
            { type: "highpass", freq: 52, Q: 0.7 },
            { type: "lowpass", freq: 680, Q: 0.85 },
            { type: "peaking", freq: 160, Q: 1.2, gain: 6 }
          ]);
          this._startTone(118, 0.012, "sine");
          this._startLoopNoise("white", 0.045, { type: "bandpass", freq: 1100, Q: 0.9 });
          break;
        }
        case "speech": {
          // Gliding formant-rich pseudo-speech modulated at ~3.8 Hz syllabic rate with pauses
          const osc = this._registerNode(this.ctx.createOscillator());
          osc.type = "sawtooth";
          osc.frequency.value = 152;

          const pitchLfo = this._registerNode(this.ctx.createOscillator());
          pitchLfo.frequency.value = 0.7;
          const pitchDepth = this._registerNode(this.ctx.createGain());
          pitchDepth.gain.value = 26;
          pitchLfo.connect(pitchDepth);
          pitchDepth.connect(osc.frequency);

          const syllabicEnv = this._registerNode(this.ctx.createGain());
          syllabicEnv.gain.value = 0.02;

          const formants = [
            { freq: 620, Q: 5.2, gain: 0.48 },
            { freq: 1380, Q: 6.0, gain: 0.34 },
            { freq: 2550, Q: 7.0, gain: 0.16 }
          ];
          for (const fm of formants) {
            const bp = this._registerNode(this.ctx.createBiquadFilter());
            bp.type = "bandpass";
            bp.frequency.value = fm.freq;
            bp.Q.value = fm.Q;
            const g = this._registerNode(this.ctx.createGain());
            g.gain.value = fm.gain;
            osc.connect(bp);
            bp.connect(g);
            g.connect(syllabicEnv);
          }

          // Subtle sibilant breath layer
          const breathNoise = this._registerNode(this.ctx.createBufferSource());
          breathNoise.buffer = createNoiseBuffer(this.ctx, "white", 3.0);
          breathNoise.loop = true;
          const breathBp = this._registerNode(this.ctx.createBiquadFilter());
          breathBp.type = "bandpass";
          breathBp.frequency.value = 2800;
          breathBp.Q.value = 1.6;
          const breathGain = this._registerNode(this.ctx.createGain());
          breathGain.gain.value = 0.06;
          breathNoise.connect(breathBp);
          breathBp.connect(breathGain);
          breathGain.connect(syllabicEnv);

          syllabicEnv.connect(this.master);
          osc.start();
          pitchLfo.start();
          breathNoise.start();

          // Schedule realistic syllabic cadence (with occasional short breath pauses)
          let step = 0;
          const triggerSyllable = () => {
            const now = this.ctx.currentTime;
            const isPause = step % 9 === 7 || step % 9 === 8;
            if (isPause) {
              syllabicEnv.gain.setTargetAtTime(0.008, now, 0.04);
            } else {
              const target = 0.18 + Math.random() * 0.24;
              syllabicEnv.gain.cancelScheduledValues(now);
              syllabicEnv.gain.setValueAtTime(Math.max(0.015, syllabicEnv.gain.value), now);
              syllabicEnv.gain.linearRampToValueAtTime(target, now + 0.045);
              syllabicEnv.gain.exponentialRampToValueAtTime(0.025, now + 0.21);
            }
            step++;
          };
          triggerSyllable();
          this.timers.push(setInterval(triggerSyllable, 240));

          // Quiet ambient room floor
          this._startLoopNoise("pink", 0.018, { type: "lowpass", freq: 500 });
          break;
        }
        case "typing": {
          // Quiet office floor + stochastic crisp mechanical keystroke transients (1.8-6.5 kHz)
          this._startLoopNoise("pink", 0.018, { type: "lowpass", freq: 550 });
          const noiseBuf = createNoiseBuffer(this.ctx, "white", 0.2);

          const scheduleClick = () => {
            const now = this.ctx.currentTime;
            const src = this.ctx.createBufferSource();
            src.buffer = noiseBuf;

            const bp = this.ctx.createBiquadFilter();
            bp.type = "bandpass";
            bp.frequency.value = 1900 + Math.random() * 4100;
            bp.Q.value = 2.0 + Math.random() * 1.8;

            const env = this.ctx.createGain();
            const amp = 0.34 + Math.random() * 0.32;
            env.gain.setValueAtTime(0.0001, now);
            env.gain.linearRampToValueAtTime(amp, now + 0.003);
            env.gain.exponentialRampToValueAtTime(0.0001, now + 0.028 + Math.random() * 0.022);

            src.connect(bp);
            bp.connect(env);
            env.connect(this.master);
            src.start(now);
            src.stop(now + 0.06);

            // Occasional low keycap thock
            const thock = this.ctx.createOscillator();
            thock.type = "triangle";
            thock.frequency.setValueAtTime(160 + Math.random() * 60, now);
            thock.frequency.exponentialRampToValueAtTime(65, now + 0.032);
            const thockEnv = this.ctx.createGain();
            thockEnv.gain.setValueAtTime(0.11, now);
            thockEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);
            thock.connect(thockEnv);
            thockEnv.connect(this.master);
            thock.start(now);
            thock.stop(now + 0.04);

            const nextDelay = 120 + Math.random() * 210;
            this.timers.push(setTimeout(scheduleClick, nextDelay));
          };
          scheduleClick();
          break;
        }
        case "whine": {
          // Sharp 3,650 Hz electronic/mechanical whistle with slight slow frequency flutter
          const { osc } = this._startTone(3650, 0.22, "sine");
          const lfo = this._registerNode(this.ctx.createOscillator());
          lfo.frequency.value = 1.6;
          const depth = this._registerNode(this.ctx.createGain());
          depth.gain.value = 9.0;
          lfo.connect(depth);
          depth.connect(osc.frequency);
          lfo.start();
          this._startTone(7300, 0.035, "sine");
          this._startLoopNoise("pink", 0.02, { type: "lowpass", freq: 900 });
          break;
        }
        case "traffic": {
          // Heavy low-frequency urban rumble (28-180 Hz) with slow pass-by modulation
          const layer = this._startLoopNoise("brown", 0.5, [
            { type: "highpass", freq: 26, Q: 0.7 },
            { type: "lowpass", freq: 210, Q: 0.9 },
            { type: "peaking", freq: 72, Q: 1.4, gain: 7 }
          ]);
          const lfo = this._registerNode(this.ctx.createOscillator());
          lfo.frequency.value = 0.16;
          const lfoDepth = this._registerNode(this.ctx.createGain());
          lfoDepth.gain.value = 0.22;
          lfo.connect(lfoDepth);
          lfoDepth.connect(layer.gain.gain);
          lfo.start();
          this._startLoopNoise("pink", 0.06, { type: "bandpass", freq: 420, Q: 0.7 });
          break;
        }
        default:
          this._startLoopNoise("pink", 0.08);
      }
    }

    stop() {
      for (const id of this.timers) {
        clearTimeout(id);
        clearInterval(id);
      }
      this.timers = [];
      for (const node of this.nodes) {
        try {
          if (typeof node.stop === "function") node.stop();
        } catch (_) {
          // Node may already be stopped
        }
        try {
          node.disconnect();
        } catch (_) {
          // Ignore disconnect errors
        }
      }
      this.nodes = [];
    }
  }

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.analyser = null;
      this.stream = null;
      this.mediaSource = null;
      this.synth = null;
      this.isRunning = false;
      this.activeSourceMode = "hardware";
      this.activeDeviceId = "";
      this.activeDeviceLabel = "";
      this.fftSize = 4096;
      this.smoothing = 0.68;
      this.rawMode = true;
      this.devices = [];
      this.onDevicesChange = null;
      this._deviceChangeBound = () => this.refreshDevices();
    }

    initDeviceListener() {
      if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === "function") {
        navigator.mediaDevices.addEventListener("devicechange", this._deviceChangeBound);
      }
    }

    async refreshDevices() {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== "function") {
        this.devices = [];
        return this.devices;
      }
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        this.devices = list
          .filter((d) => d.kind === "audioinput")
          .map((d, idx) => {
            const cls = classifyDevice(d.label);
            return {
              deviceId: d.deviceId,
              label: d.label || `音频输入设备 ${idx + 1} (待授权获取名称)`,
              hasLabel: Boolean(d.label),
              category: cls
            };
          });
        if (typeof this.onDevicesChange === "function") {
          this.onDevicesChange(this.devices);
        }
      } catch (err) {
        console.warn("enumerateDevices failed:", err);
      }
      return this.devices;
    }

    ensureContext() {
      const AudioCtx = root.AudioContext || root.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error("当前浏览器不支持 Web Audio API，请使用 Chrome、Edge 或新版 Safari。");
      }
      if (!this.ctx) {
        this.ctx = new AudioCtx({ latencyHint: "interactive" });
      }
      if (!this.analyser) {
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = this.fftSize;
        this.analyser.smoothingTimeConstant = this.smoothing;
        this.analyser.minDecibels = -110;
        this.analyser.maxDecibels = 0;
      }
      return this.ctx;
    }

    setFftSize(size) {
      const valid = [1024, 2048, 4096, 8192, 16384].includes(size) ? size : 4096;
      this.fftSize = valid;
      if (this.analyser) {
        this.analyser.fftSize = valid;
      }
    }

    setSmoothing(val) {
      const clamped = Math.max(0.1, Math.min(0.95, Number(val) || 0.68));
      this.smoothing = clamped;
      if (this.analyser) {
        this.analyser.smoothingTimeConstant = clamped;
      }
    }

    async startCapture(options) {
      const opts = options || {};
      const mode = opts.sourceMode || "hardware";
      const deviceId = opts.deviceId || "";
      const rawMode = opts.rawMode !== undefined ? Boolean(opts.rawMode) : true;

      this.stopCapture();
      this.activeSourceMode = mode;
      this.rawMode = rawMode;

      const ctx = this.ensureContext();
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      this.analyser.fftSize = this.fftSize;
      this.analyser.smoothingTimeConstant = this.smoothing;

      if (mode.startsWith("cal:")) {
        const preset = mode.slice(4);
        this.synth = new CalibrationSynth(ctx, this.analyser);
        this.synth.start(preset);
        this.activeDeviceId = "";
        this.activeDeviceLabel = `[标定测试源] ${preset}`;
        this.isRunning = true;
        return {
          mode,
          sampleRate: ctx.sampleRate,
          deviceLabel: this.activeDeviceLabel,
          category: { type: "calibration", label: "标定测试源", tagClass: "tag-amber" }
        };
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const ctxHint = !root.isSecureContext
          ? "当前页面处于非安全上下文（如局域网 HTTP IP 或受限 file://）。请通过 http://127.0.0.1:8765、http://localhost（Windows 可双击 start-windows.bat）或 HTTPS 访问以启用麦克风硬件采集，或切换至 [标定测试源] 体验。"
          : "当前浏览器不支持实时麦克风采集（getUserMedia 不可用），请使用新版 Chrome / Edge / Firefox，或切换至 [标定测试源] 体验。";
        throw new Error(ctxHint);
      }

      const audioConstraints = {
        echoCancellation: !rawMode,
        noiseSuppression: !rawMode,
        autoGainControl: !rawMode
      };
      if (deviceId) {
        audioConstraints.deviceId = { exact: deviceId };
      }

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
      } catch (err) {
        if (err && (err.name === "OverconstrainedError" || err.name === "NotFoundError") && deviceId) {
          audioConstraints.deviceId = { ideal: deviceId };
          stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
        } else {
          throw err;
        }
      }

      this.stream = stream;
      this.mediaSource = ctx.createMediaStreamSource(stream);
      this.mediaSource.connect(this.analyser);
      this.isRunning = true;

      const tracks = stream.getAudioTracks();
      const activeTrack = tracks[0];
      const settings = activeTrack && activeTrack.getSettings ? activeTrack.getSettings() : {};
      this.activeDeviceId = settings.deviceId || deviceId;
      this.activeDeviceLabel = (activeTrack && activeTrack.label) || "默认音频输入设备";

      // Immediately refresh device list now that microphone permission is granted
      await this.refreshDevices();

      return {
        mode: "hardware",
        sampleRate: ctx.sampleRate,
        deviceId: this.activeDeviceId,
        deviceLabel: this.activeDeviceLabel,
        category: classifyDevice(this.activeDeviceLabel)
      };
    }

    stopCapture() {
      this.isRunning = false;
      if (this.synth) {
        this.synth.stop();
        this.synth = null;
      }
      if (this.mediaSource) {
        try {
          this.mediaSource.disconnect();
        } catch (_) {
          // Ignore
        }
        this.mediaSource = null;
      }
      if (this.stream) {
        for (const track of this.stream.getTracks()) {
          try {
            track.stop();
          } catch (_) {
            // Ignore
          }
        }
        this.stream = null;
      }
    }

    getSampleRate() {
      return this.ctx ? this.ctx.sampleRate : 48000;
    }

    getFrequencyBinCount() {
      return this.analyser ? this.analyser.frequencyBinCount : this.fftSize / 2;
    }

    getFftSize() {
      return this.analyser ? this.analyser.fftSize : this.fftSize;
    }

    pullFrames(freqOut, timeOut) {
      if (!this.analyser || !this.isRunning) return false;
      this.analyser.getFloatFrequencyData(freqOut);
      this.analyser.getFloatTimeDomainData(timeOut);
      return true;
    }
  }

  AW.classifyDevice = classifyDevice;
  AW.AudioEngine = AudioEngine;
})(window);
