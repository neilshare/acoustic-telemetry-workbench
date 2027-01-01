/* =====================================================================
   Heuristic Acoustic Source Classifier & Session Summary Aggregator
   Scores 9 environmental sound archetypes with continuous feature
   membership, EMA smoothing, quantitative evidence chains, context-aware
   uncertainty advisories, and full-session aggregation (Leq, Lmax, L90).
   ===================================================================== */
(function (root) {
  "use strict";

  const AW = (root.AcousticWorkbench = root.AcousticWorkbench || {});

  const ARCHETYPES = [
    {
      id: "quiet_floor",
      name: "极安静本底 / 电子底噪",
      shortName: "静谧本底",
      color: "#4d647d",
      isAlert: false
    },
    {
      id: "mains_hum",
      name: "工频电磁嗡鸣 / 变压器谐波",
      shortName: "工频嗡鸣",
      color: "#ffb627",
      isAlert: true
    },
    {
      id: "hvac_fan",
      name: "空调 / 通风风扇 / 机箱稳态气流",
      shortName: "通风/风扇",
      color: "#19f0c2",
      isAlert: false
    },
    {
      id: "traffic_rumble",
      name: "室外交通车流 / 低频结构共振",
      shortName: "低频交通",
      color: "#4aa8ff",
      isAlert: false
    },
    {
      id: "human_speech",
      name: "人声交谈 / 语音播报",
      shortName: "人声交谈",
      color: "#57d996",
      isAlert: false
    },
    {
      id: "keyboard_office_transients",
      name: "键盘敲击 / 办公桌瞬态声",
      shortName: "键盘/办公瞬态",
      color: "#ff9b42",
      isAlert: false
    },
    {
      id: "impulsive_impact",
      name: "突发撞击 / 关门 / 尖锐瞬态",
      shortName: "突发撞击",
      color: "#ff3b5c",
      isAlert: true
    },
    {
      id: "high_freq_whine",
      name: "高频机械 / 电子啸叫 (线圈/轴承)",
      shortName: "高频啸叫",
      color: "#ff5c7c",
      isAlert: true
    },
    {
      id: "broadband_media",
      name: "宽频环境声 / 音乐媒体 / 混合噪声",
      shortName: "宽频混合声",
      color: "#7f93ad",
      isAlert: false
    }
  ];

  function getArchetype(id) {
    return ARCHETYPES.find((a) => a.id === id) || ARCHETYPES[ARCHETYPES.length - 1];
  }

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function ramp(val, low, high) {
    if (high <= low) return val >= high ? 1 : 0;
    return clamp01((val - low) / (high - low));
  }

  function bell(val, center, halfWidth) {
    return Math.max(0, 1 - Math.abs(val - center) / halfWidth);
  }

  function fmtHz(hz) {
    if (!Number.isFinite(hz) || hz <= 0) return "--";
    return hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${hz.toFixed(0)} Hz`;
  }

  class SourceClassifier {
    constructor() {
      this.reset();
    }

    reset() {
      this.smoothScores = {};
      for (const a of ARCHETYPES) {
        this.smoothScores[a.id] = 0;
      }
      this.lastTopId = null;
      this.stablePrimaryId = null;
      this.challengerId = null;
      this.challengerSinceMs = 0;
      this.snrRmsSmooth = -75;
      this.isLowSnr = false;
      this.isOverlapAmbiguous = false;
      this.hasWindowConverged = false;
      this.latchedUncertainty = null;
      this.latchedUncertaintyTag = "常规边界";
      this.lastUncertaintyUpdateMs = 0;
      this.lastContextKey = "";
    }

    classify(features, context) {
      const ctx = context || {};
      const rms = features.rmsDbfs;
      const b = features.bands; // 0:sub, 1:low, 2:lowmid, 3:mid, 4:highmid, 5:high, 6:ultra
      const subShare = b[0].sharePct / 100;
      const lowShare = b[1].sharePct / 100;
      const lowMidShare = b[2].sharePct / 100;
      const midShare = b[3].sharePct / 100;
      const highMidShare = b[4].sharePct / 100;
      const highShare = b[5].sharePct / 100;
      const ultraShare = b[6].sharePct / 100;

      const lowTotal = subShare + lowShare;
      const upperTotal = highMidShare + highShare + ultraShare;
      const sfm = features.spectralFlatness;
      const harm = features.harmonicity;
      const stat = features.stationarityPct / 100;
      const trans = features.transientRate;
      const speechMod = features.speechModScore;
      const crest = features.crestDb;
      const peaks = features.peaks || [];
      const p1 = peaks[0] || { freq: 0, db: -110, prominence: 0 };

      // Helper for 50/60 Hz mains hum harmonics
      const isMainsFreq = (f) => {
        const targets50 = [50, 100, 150, 200, 250, 300];
        const targets60 = [60, 120, 180, 240, 300];
        const match = (arr) => arr.some((t) => Math.abs(f - t) / t < 0.055);
        return match(targets50) || match(targets60);
      };
      const mainsPeakHits = peaks.slice(0, 4).filter((pk) => pk.prominence >= 8 && isMainsFreq(pk.freq)).length;
      const hasStrongMainsP1 = p1.freq >= 46 && p1.freq <= 190 && isMainsFreq(p1.freq) && p1.prominence >= 10;

      // High-frequency narrowband whine check (> 1.8 kHz sharp peak)
      const whinePeak = peaks.find((pk) => pk.freq >= 1800 && pk.freq <= 15000 && pk.prominence >= 16);

      // Compute raw continuous scores for each archetype
      const raw = {
        quiet_floor: rms < -68 ? ramp(-rms, 65, 86) * 1.15 : rms < -60 ? ramp(-rms, 60, 68) * 0.45 : 0.02,

        mains_hum:
          rms > -82
            ? clamp01(
                (hasStrongMainsP1 ? 0.52 : 0.05) +
                  Math.min(0.32, mainsPeakHits * 0.14) +
                  stat * 0.24 +
                  ramp(harm, 0.38, 0.72) * 0.22 -
                  ramp(trans, 1.5, 4.0) * 0.32 -
                  ramp(speechMod, 0.45, 0.85) * 0.25
              )
            : 0,

        hvac_fan:
          rms > -76
            ? clamp01(
                ramp(lowTotal + lowMidShare, 0.38, 0.82) * 0.46 +
                  stat * 0.36 +
                  (1 - ramp(harm, 0.55, 0.85)) * 0.22 +
                  ramp(sfm, 0.05, 0.36) * 0.14 +
                  (1 - ramp(trans, 0.9, 3.0)) * 0.16 -
                  (hasStrongMainsP1 && mainsPeakHits >= 2 ? 0.38 : 0) -
                  ramp(speechMod, 0.38, 0.78) * 0.30
              )
            : 0,

        traffic_rumble:
          rms > -76
            ? clamp01(
                ramp(subShare * 1.45 + lowShare * 0.85, 0.48, 0.92) * 0.58 +
                  bell(features.spectralCentroidHz, 120, 190) * 0.25 +
                  (1 - ramp(harm, 0.48, 0.78)) * 0.20 +
                  ramp(features.levelStdDb, 0.6, 4.8) * 0.16 -
                  (hasStrongMainsP1 && mainsPeakHits >= 2 ? 0.42 : 0) -
                  ramp(upperTotal, 0.18, 0.45) * 0.35
              )
            : 0,

        human_speech:
          rms > -72
            ? clamp01(
                ramp(lowMidShare + midShare + highMidShare * 0.85, 0.42, 0.84) * 0.42 +
                  ramp(speechMod, 0.18, 0.65) * 0.44 +
                  bell(features.syllabicRateHz, 3.8, 3.2) * 0.20 +
                  (1 - ramp(stat, 0.72, 0.96)) * 0.14 -
                  (whinePeak && whinePeak.prominence > 22 ? 0.35 : 0)
              )
            : 0,

        keyboard_office_transients:
          rms > -74
            ? clamp01(
                ramp(trans, 0.9, 4.2) * 0.46 +
                  ramp(upperTotal, 0.20, 0.65) * 0.34 +
                  ramp(crest, 8.5, 16.0) * 0.22 +
                  ramp(features.spectralFlux, 0.18, 0.65) * 0.14 -
                  (whinePeak && whinePeak.prominence > 22 && stat > 0.75 ? 0.42 : 0)
              )
            : 0,

        impulsive_impact:
          rms > -68
            ? clamp01(
                ramp(crest, 13.5, 22.0) * 0.48 +
                  ramp(features.spectralFlux, 0.35, 1.05) * 0.30 +
                  ramp(features.dynamicSpreadDb, 8.0, 22.0) * 0.22 +
                  (trans > 0.3 && trans < 2.2 ? 0.14 : 0)
              )
            : 0,

        high_freq_whine:
          rms > -80 && whinePeak
            ? clamp01(
                0.38 +
                  ramp(whinePeak.prominence, 14, 30) * 0.42 +
                  stat * 0.22 +
                  ramp(harm, 0.35, 0.72) * 0.14 -
                  ramp(trans, 2.0, 5.0) * 0.30
              )
            : 0,

        broadband_media:
          rms > -72
            ? clamp01(
                0.28 +
                  ramp(sfm, 0.15, 0.62) * 0.22 +
                  (1 - Math.abs(lowTotal - 0.35)) * 0.15 +
                  (1 - ramp(harm, 0.68, 0.92)) * 0.1
              )
            : 0
      };

      // Smooth EMA scores for flicker-free diagnosis
      const alpha = 0.26;
      const ranked = [];
      for (const a of ARCHETYPES) {
        this.smoothScores[a.id] = this.smoothScores[a.id] * (1 - alpha) + clamp01(raw[a.id]) * alpha;
        ranked.push({
          ...a,
          score: this.smoothScores[a.id],
          rawScore: clamp01(raw[a.id])
        });
      }
      ranked.sort((x, y) => y.score - x.score);

      const nowMs = features.timestampMs || (typeof performance !== "undefined" ? performance.now() : Date.now());

      // Primary source hysteresis: hold current winner unless challenger leads by >= 0.05
      // or holds the lead continuously for >= 850 ms.
      const leader = ranked[0];
      if (!this.stablePrimaryId) {
        this.stablePrimaryId = leader.id;
        this.challengerId = null;
        this.challengerSinceMs = 0;
      } else if (leader.id === this.stablePrimaryId) {
        this.challengerId = null;
        this.challengerSinceMs = 0;
      } else {
        const holder = ranked.find((r) => r.id === this.stablePrimaryId) || leader;
        const leadGap = leader.score - holder.score;
        if (this.challengerId !== leader.id) {
          this.challengerId = leader.id;
          this.challengerSinceMs = nowMs;
        }
        if (leadGap >= 0.05 || nowMs - this.challengerSinceMs >= 850) {
          this.stablePrimaryId = leader.id;
          this.challengerId = null;
          this.challengerSinceMs = 0;
        }
      }

      const primary = ranked.find((r) => r.id === this.stablePrimaryId) || ranked[0];
      const secondary = ranked.find((r) => r.id !== primary.id) || ranked[1];
      const margin = Math.max(0, primary.score - (secondary ? secondary.score : 0));

      // Transparent confidence calculation
      const snrFactor = clamp01((rms + 84) / 26); // low SNR penalizes confidence
      const maturityFactor = 0.55 + 0.45 * features.windowMaturity;
      const rawConf =
        (28 + primary.score * 48 + Math.min(20, margin * 52)) *
        (primary.id === "quiet_floor" ? 0.92 : 0.45 + 0.55 * snrFactor) *
        maturityFactor;
      const confidencePct = Math.round(Math.max(25, Math.min(95, rawConf)));
      const confidenceTier =
        confidencePct >= 72 ? "高置信度" : confidencePct >= 50 ? "中置信度" : "低置信度";

      // Secondary co-existing source badge
      const hasSecondary =
        secondary &&
        secondary.id !== "quiet_floor" &&
        secondary.score >= 0.32 &&
        secondary.score >= primary.score * 0.62;

      // Schmitt-trigger deadbands for calm, chatter-free uncertainty evaluation
      this.snrRmsSmooth = this.snrRmsSmooth * 0.9 + rms * 0.1;
      if (!this.isLowSnr && this.snrRmsSmooth < -65.5) {
        this.isLowSnr = true;
      } else if (this.isLowSnr && this.snrRmsSmooth > -60.5) {
        this.isLowSnr = false;
      }

      if (!this.isOverlapAmbiguous && (hasSecondary || margin < 0.12)) {
        this.isOverlapAmbiguous = true;
      } else if (
        this.isOverlapAmbiguous &&
        !hasSecondary &&
        margin > 0.19 &&
        (!secondary || secondary.score < 0.27)
      ) {
        this.isOverlapAmbiguous = false;
      }

      if (!this.hasWindowConverged && features.windowMaturity >= 0.92) {
        this.hasWindowConverged = true;
      } else if (this.hasWindowConverged && features.windowMaturity < 0.55) {
        this.hasWindowConverged = false;
      }

      // Dynamic quantitative evidence chain (fixed 4-slot layout)
      const evidence = this._buildEvidence(primary, secondary, margin, features, mainsPeakHits, whinePeak);

      // Context-sensitive uncertainty disclosures with 1.5s dwell latch
      const tierTag =
        confidenceTier === "高置信度"
          ? "常规边界"
          : confidenceTier === "中置信度"
          ? "存在叠加"
          : "高不确定";
      const contextKey = `${Boolean(ctx.isCalibration)}|${ctx.rawMode !== false}|${primary.id}`;
      if (
        !this.latchedUncertainty ||
        contextKey !== this.lastContextKey ||
        nowMs - this.lastUncertaintyUpdateMs >= 1500
      ) {
        this.latchedUncertainty = this._buildUncertainty(primary, secondary, ctx);
        this.latchedUncertaintyTag = tierTag;
        this.lastUncertaintyUpdateMs = nowMs;
        this.lastContextKey = contextKey;
      }

      return {
        primary,
        secondary: hasSecondary ? secondary : null,
        ranked,
        confidencePct,
        confidenceTier,
        margin,
        evidence,
        uncertainty: this.latchedUncertainty,
        uncertaintyTag: this.latchedUncertaintyTag
      };
    }

    _buildEvidence(primary, secondary, margin, f, mainsPeakHits, whinePeak) {
      const domLow = fmtHz(f.dominantRange.lowHz);
      const domHigh = fmtHz(f.dominantRange.highHz);
      const domBand = f.dominantBand;
      const p1 = f.peaks[0];
      const list = [];

      list.push({
        tag: "频谱能量",
        text: `主能量集中于 ${domLow} – ${domHigh}（占比 ${f.dominantRange.concentrationPct.toFixed(
          0
        )}%），最强频段为「${domBand.name} ${domBand.range} Hz」占总能量 ${domBand.sharePct.toFixed(1)}%。`
      });

      if (primary.id === "mains_hum") {
        list.push({
          tag: "谐波匹配",
          text: `检测到 ${mainsPeakHits} 个 50/60 Hz 工频倍频候选峰，主峰 ${fmtHz(
            p1 ? p1.freq : 0
          )} 局部显著度达 +${p1 ? p1.prominence.toFixed(1) : 0} dB，窄带谐波度 ${(f.harmonicity * 100).toFixed(0)}%。`
        });
      } else if (primary.id === "high_freq_whine" && whinePeak) {
        list.push({
          tag: "窄带啸叫",
          text: `高频段锁定极尖锐窄带峰 ${fmtHz(whinePeak.freq)}，高于邻近背景噪声 +${whinePeak.prominence.toFixed(
            1
          )} dB，符合电感/轴承/电子啸叫声纹。`
        });
      } else if (primary.id === "human_speech") {
        list.push({
          tag: "语谱调制",
          text: `300–3400 Hz 语音带出现 ${(f.syllabicModDepth * 100).toFixed(
            0
          )}% 包络起伏，调制速率约 ${f.syllabicRateHz.toFixed(1)} Hz，落入常见音节节奏区间。`
        });
      } else if (primary.id === "keyboard_office_transients") {
        list.push({
          tag: "瞬态脉冲",
          text: `当前窗口检出脉冲事件 ${f.transientRate.toFixed(
            1
          )} 次/秒，波峰因数 ${f.crestDb.toFixed(1)} dB，高频瞬态与敲击声特征吻合。`
        });
      } else if (primary.id === "impulsive_impact") {
        list.push({
          tag: "冲击特征",
          text: `波峰因数高达 ${f.crestDb.toFixed(1)} dB，动态起伏范围 L10−L90 达 ${f.dynamicSpreadDb.toFixed(
            1
          )} dB，出现显著短时能量突变。`
        });
      } else if (primary.id === "hvac_fan") {
        list.push({
          tag: "稳态声纹",
          text: `时域稳态指数 ${f.stationarityPct}%（波动标准差 ${f.levelStdDb.toFixed(
            1
          )} dB），缺乏剧烈脉冲（${f.transientRate.toFixed(1)} 次/秒），呈典型连续气流/风扇特征。`
        });
      } else if (primary.id === "traffic_rumble") {
        const lowSum = f.bands[0].sharePct + f.bands[1].sharePct;
        list.push({
          tag: "低频滚降",
          text: `20–250 Hz 极低频与低频合计占 ${lowSum.toFixed(1)}%，频谱质心偏低（${fmtHz(
            f.spectralCentroidHz
          )}），伴随慢速幅值起伏（波动 ${f.levelStdDb.toFixed(1)} dB）。`
        });
      } else {
        list.push({
          tag: "声纹概况",
          text: `谱平坦度 SFM=${f.spectralFlatness.toFixed(2)}，窄带谐波度 ${(
            f.harmonicity * 100
          ).toFixed(0)}%，时域稳态指数 ${f.stationarityPct}%。`
        });
      }

      list.push({
        tag: "时间演化",
        text: `窗口内 RMS ${f.rmsDbfs.toFixed(1)} dBFS，本底 L90 ${f.l90Db.toFixed(
          1
        )} dBFS，瞬态率 ${f.transientRate.toFixed(1)} 次/秒，形态归类为「${f.spectralShape}」。`
      });

      if (secondary && secondary.score >= 0.32) {
        list.push({
          tag: "次级候选",
          text: `第二匹配候选为「${secondary.shortName}」（相对权重 ${(secondary.score * 100).toFixed(
            0
          )}%），表明现场可能存在声源叠加。`
        });
      } else {
        list.push({
          tag: "主次区分",
          text: `当前主导声源特征明确（主次分差 ${(margin * 100).toFixed(
            0
          )}%），未检出显著并发叠加干扰。`
        });
      }

      return list;
    }

    _buildUncertainty(primary, secondary, ctx) {
      const items = [];
      if (!this.hasWindowConverged) {
        items.push("分析窗口正在累积样本建立统计基准，低频稳态与周期特征将随缓冲趋于稳定。");
      }
      if (this.isLowSnr) {
        items.push("当前输入信噪比偏低（接近本底阈值），微弱频谱特征易受麦克风前级底噪干扰。");
      }
      if (this.isOverlapAmbiguous) {
        items.push(
          `多声源特征接近（存在「${
            secondary ? secondary.shortName : "并发声源"
          }」混叠可能），重叠频段区分度受限。`
        );
      }
      if (primary.id === "mains_hum" || primary.id === "traffic_rumble") {
        items.push("低频声波易经墙体、桌面固体传导并产生驻波，单麦无法区分空气传播与结构共振来源。");
      }
      if (ctx.rawMode === false) {
        items.push("当前已关闭「原生测量模式」，浏览器降噪/AGC 可能削弱稳态风扇与工频噪声特征。");
      }
      if (ctx.isCalibration) {
        items.push("当前正在使用内置 [标定测试源] 模拟信号，用于功能验证与声纹自检，非真实环境麦克风采集。");
      } else {
        items.push("单通道消费级麦克风未经声学计量校准，缺乏空间方位（DoA）信息，且 60 Hz 以下常见硬件滚降。");
      }
      return items.slice(0, 4);
    }
  }

  class SessionAggregator {
    constructor() {
      this.reset();
    }

    reset() {
      this.frameCount = 0;
      this.totalDurationSec = 0;
      this.lastTickMs = 0;
      this.energySum = 0;
      this.energySamples = 0;
      this.lMaxDb = -110;
      this.rmsHistorySampled = [];
      this.lastSampledMs = 0;
      this.sourceDurations = {};
      for (const a of ARCHETYPES) {
        this.sourceDurations[a.id] = 0;
      }
      this.domLowAcc = 0;
      this.domHighAcc = 0;
      this.timeline = [];
      this.lastTimelineRegime = null;
      this.lastTimelineTimeMs = 0;
      this.lastReport = null;
    }

    update(features, inference, nowMs) {
      if (this.lastTickMs === 0) {
        this.lastTickMs = nowMs;
        return;
      }
      const dt = Math.min(0.25, Math.max(0.008, (nowMs - this.lastTickMs) / 1000));
      this.lastTickMs = nowMs;

      this.frameCount++;
      this.totalDurationSec += dt;

      // Energetic average for Leq
      const pow = Math.pow(10, features.rmsDbfs / 10);
      this.energySum += pow * dt;
      this.energySamples += dt;

      if (features.peakDbfs > this.lMaxDb) {
        this.lMaxDb = features.peakDbfs;
      }

      // Accumulate dominant frequency cluster weighted by duration
      this.domLowAcc += features.dominantRange.lowHz * dt;
      this.domHighAcc += features.dominantRange.highHz * dt;

      // Subsample RMS every 150 ms for full-session L90
      if (nowMs - this.lastSampledMs >= 150) {
        this.rmsHistorySampled.push(features.rmsDbfs);
        if (this.rmsHistorySampled.length > 2400) this.rmsHistorySampled.shift();
        this.lastSampledMs = nowMs;
      }

      // Accumulate source regime duration
      const pid = inference.primary.id;
      this.sourceDurations[pid] = (this.sourceDurations[pid] || 0) + dt;

      // Record state transition timeline (throttled to avoid jitter spam)
      if (
        pid !== this.lastTimelineRegime &&
        (this.lastTimelineTimeMs === 0 || nowMs - this.lastTimelineTimeMs >= 1600)
      ) {
        this.lastTimelineRegime = pid;
        this.lastTimelineTimeMs = nowMs;
        this._pushTimeline(
          this.totalDurationSec,
          `识别为「${inference.primary.shortName}」(${inference.confidencePct}% · ${fmtHz(
            features.dominantRange.lowHz
          )}–${fmtHz(features.dominantRange.highHz)})`,
          inference.primary.isAlert
        );
      } else if (
        features.crestDb > 17.5 &&
        features.rmsDbfs > -48 &&
        nowMs - this.lastTimelineTimeMs >= 3200
      ) {
        this.lastTimelineTimeMs = nowMs;
        this._pushTimeline(
          this.totalDurationSec,
          `捕捉到高动态突发瞬态 (峰值 ${features.peakDbfs.toFixed(1)} dBFS / 波峰因数 ${features.crestDb.toFixed(
            1
          )} dB)`,
          true
        );
      }
    }

    _pushTimeline(sec, message, isAlert) {
      const m = Math.floor(sec / 60);
      const s = (sec % 60).toFixed(0).padStart(2, "0");
      this.timeline.unshift({
        timeLabel: `${String(m).padStart(2, "0")}:${s}`,
        message,
        isAlert: Boolean(isAlert)
      });
      if (this.timeline.length > 18) {
        this.timeline.pop();
      }
    }

    getSummary(latestFeatures, latestInference, deviceInfo) {
      const leqDb =
        this.energySamples > 0
          ? Math.max(-110, Math.min(0, 10 * Math.log10(this.energySum / this.energySamples + 1e-12)))
          : -110;
      const leqSpl = Math.max(24, Math.min(125, leqDb + 98));

      let sessionL90 = -110;
      if (this.rmsHistorySampled.length > 0) {
        const sorted = this.rmsHistorySampled.slice().sort((a, b) => a - b);
        const idx = Math.floor((sorted.length - 1) * 0.1);
        sessionL90 = sorted[idx];
      }

      const avgLow = this.totalDurationSec > 0 ? this.domLowAcc / this.totalDurationSec : 0;
      const avgHigh = this.totalDurationSec > 0 ? this.domHighAcc / this.totalDurationSec : 0;

      // Composition breakdown sorted by duration share
      const composition = ARCHETYPES.map((a) => ({
        ...a,
        durationSec: this.sourceDurations[a.id] || 0,
        sharePct:
          this.totalDurationSec > 0 ? ((this.sourceDurations[a.id] || 0) / this.totalDurationSec) * 100 : 0
      }))
        .filter((c) => c.sharePct >= 1.0)
        .sort((x, y) => y.sharePct - x.sharePct);

      // Environmental grade based on estimated Leq & peak behavior
      let grade = { label: "未评级", tagClass: "tag-neutral" };
      if (this.frameCount > 0) {
        if (leqDb < -56) {
          grade = { label: "优良静谧", tagClass: "tag-cyan" };
        } else if (leqDb < -38) {
          grade = { label: "常规稳态", tagClass: "tag-blue" };
        } else if (leqDb < -24) {
          grade = { label: "活跃干扰", tagClass: "tag-amber" };
        } else {
          grade = { label: "高噪预警", tagClass: "tag-crimson" };
        }
      }

      const topSource = composition[0] || (latestInference ? latestInference.primary : null);
      let narrative = "尚无会话分析结果。";
      if (this.frameCount > 0 && topSource && latestFeatures && latestInference) {
        const secPart =
          composition.length > 1 && composition[1].sharePct >= 10
            ? `，次要伴随「${composition[1].shortName}」（${composition[1].sharePct.toFixed(0)}%）`
            : "";
        const advice =
          topSource.id === "mains_hum"
            ? "建议排查电源适配器、接地环路或附近变压器/LED驱动设备。"
            : topSource.id === "high_freq_whine"
            ? "建议重点检查开关电源电感、风扇轴承或高频电子设备。"
            : topSource.id === "hvac_fan"
            ? "环境以稳态机械通风背景噪声为主，可检查出风口共振或设备减振垫。"
            : topSource.id === "traffic_rumble"
            ? "低频穿透明显，可通过强化窗体密封与低频隔声结构改善。"
            : topSource.id === "human_speech"
            ? "中频语音能量显著，属于典型的办公/交谈活跃声场。"
            : topSource.id === "keyboard_office_transients"
            ? "呈现近场高频瞬态特征，多来自机械键盘/鼠标或桌面敲击。"
            : topSource.id === "impulsive_impact"
            ? "存在明显高动态冲击事件，建议结合时间线复核突发声源。"
            : "当前整体声压处于较低水平，声场环境平稳。";

        narrative = `累计监测 ${this.totalDurationSec.toFixed(1)} 秒，会话等效声级 Leq 为 ${leqDb.toFixed(
          1
        )} dBFS（相对估算 ≈ ${leqSpl.toFixed(0)} dB SPL），背景本底 L90 为 ${sessionL90.toFixed(
          1
        )} dBFS，最大峰值 ${this.lMaxDb.toFixed(1)} dBFS。主能量频段集中于 ${fmtHz(avgLow)} – ${fmtHz(
          avgHigh
        )}，期间主导声源为「${topSource.name}」（占比 ${topSource.sharePct ? topSource.sharePct.toFixed(0) : "100"}%）${secPart}。${advice}`;
      }

      const p1 = latestFeatures && latestFeatures.peaks && latestFeatures.peaks[0];
      const fallbackPeak = latestFeatures && latestFeatures.maxSpectralPeak;
      const currentSnapshot = {
        primaryPeakDb: p1 ? p1.db : fallbackPeak ? fallbackPeak.db : -110,
        primaryPeakFreqHz: p1 ? p1.freq : fallbackPeak ? fallbackPeak.freq : 0,
        primaryPeakBand: p1 ? p1.bandName : fallbackPeak ? fallbackPeak.bandName : "--",
        primaryPeakProminenceDb: p1 ? p1.prominence : fallbackPeak ? fallbackPeak.prominence : 0,
        instantTimePeakDbfs: latestFeatures ? latestFeatures.peakDbfs : -110,
        sessionMaxPeakDbfs: this.lMaxDb,
        currentRmsDbfs: latestFeatures ? latestFeatures.rmsDbfs : -110,
        currentSplEstimate: latestFeatures ? latestFeatures.splEstimate : 24,
        currentCrestDb: latestFeatures ? latestFeatures.crestDb : 0,
        currentStationarityPct: latestFeatures ? latestFeatures.stationarityPct : 0,
        dominantLowHz: latestFeatures ? latestFeatures.dominantRange.lowHz : 0,
        dominantHighHz: latestFeatures ? latestFeatures.dominantRange.highHz : 0,
        bandwidthHz: latestFeatures ? latestFeatures.dominantRange.bandwidthHz : 0,
        concentrationPct: latestFeatures ? latestFeatures.dominantRange.concentrationPct : 0,
        spectralShape: latestFeatures ? latestFeatures.spectralShape : "未分析",
        sampleRate: latestFeatures ? latestFeatures.sampleRate : 48000,
        fftSize: latestFeatures ? latestFeatures.fftSize : 4096,
        windowSec: latestFeatures && Number.isFinite(latestFeatures.windowSec) ? latestFeatures.windowSec : 3.0,
        sensitivityDb: latestFeatures && Number.isFinite(latestFeatures.sensitivityDb) ? latestFeatures.sensitivityDb : 6.0
      };

      const report = {
        timestamp: new Date().toISOString(),
        device: deviceInfo || {},
        frameCount: this.frameCount,
        totalDurationSec: this.totalDurationSec,
        leqDb,
        leqSpl,
        lMaxDb: this.lMaxDb,
        l90Db: sessionL90,
        avgDominantLowHz: avgLow,
        avgDominantHighHz: avgHigh,
        grade,
        composition,
        narrative,
        timeline: this.timeline.slice(),
        latestInference: latestInference
          ? {
              source: latestInference.primary.name,
              confidencePct: latestInference.confidencePct,
              confidenceTier: latestInference.confidenceTier,
              evidence: latestInference.evidence,
              uncertainty: latestInference.uncertainty
            }
          : null,
        latestPeaks: latestFeatures ? latestFeatures.peaks : [],
        latestBands: latestFeatures ? latestFeatures.bands : [],
        currentSnapshot
      };

      this.lastReport = report;
      return report;
    }

    formatMarkdown(report) {
      if (!report || !report.frameCount) return "暂无可导出的音频监测报告。";
      const lines = [
        `# RT-20200 本地音频环境监测诊断报告`,
        `- **生成时间**: ${report.timestamp}`,
        `- **信号源/设备**: ${report.device.label || "未知"} (${report.device.categoryLabel || "未分类"})`,
        `- **监测时长**: ${report.totalDurationSec.toFixed(1)} s (${report.frameCount} 帧)`,
        `- **声环境评级**: ${report.grade.label}`,
        ``,
        `## 一、声学统计指标`,
        `- 等效声级 Leq: ${report.leqDb.toFixed(1)} dBFS (相对估算 ≈ ${report.leqSpl.toFixed(0)} dB SPL*)`,
        `- 会话最大峰值 Lmax: ${report.lMaxDb.toFixed(1)} dBFS`,
        `- 本底噪声 L90: ${report.l90Db.toFixed(1)} dBFS`,
        `- 平均主频区间: ${fmtHz(report.avgDominantLowHz)} – ${fmtHz(report.avgDominantHighHz)}`
      ];
      if (report.currentSnapshot) {
        const s = report.currentSnapshot;
        lines.push(
          `- 当前最大峰值 (频谱主峰 / 瞬时峰值): ${s.primaryPeakDb.toFixed(1)} dB / ${s.instantTimePeakDbfs.toFixed(1)} dBFS`,
          `- 峰值对应频率: ${fmtHz(s.primaryPeakFreqHz)} (${s.primaryPeakBand})`,
          `- 当前频率区间: ${fmtHz(s.dominantLowHz)} – ${fmtHz(s.dominantHighHz)} (Δf ${fmtHz(s.bandwidthHz)} · 集中度 ${s.concentrationPct.toFixed(0)}%)`
        );
      }
      lines.push(``, `## 二、声源推断与依据`);
      if (report.latestInference) {
        lines.push(
          `- **当前主导判断**: ${report.latestInference.source} (${report.latestInference.confidencePct}% · ${report.latestInference.confidenceTier})`
        );
        for (const ev of report.latestInference.evidence) {
          lines.push(`  - [${ev.tag}] ${ev.text}`);
        }
        lines.push(`- **不确定性说明**:`);
        for (const u of report.latestInference.uncertainty) {
          lines.push(`  - ${u}`);
        }
      }
      lines.push(``, `## 三、会话主导声源占比`);
      for (const c of report.composition) {
        lines.push(`- ${c.shortName}: ${c.sharePct.toFixed(1)}% (${c.durationSec.toFixed(1)} s)`);
      }
      lines.push(``, `## 四、综合诊断结论`, report.narrative);
      lines.push(
        ``,
        `> *注：dB SPL 为基于典型消费级麦克风灵敏度的相对估算值，未经计量级声级计校准。`
      );
      return lines.join("\n");
    }
  }

  AW.ARCHETYPES = ARCHETYPES;
  AW.getArchetype = getArchetype;
  AW.fmtHz = fmtHz;
  AW.SourceClassifier = SourceClassifier;
  AW.SessionAggregator = SessionAggregator;
})(window);
