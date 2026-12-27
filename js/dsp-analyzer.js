/* =====================================================================
   DSP Acoustic Analyzer
   Real-time feature extraction: RMS/Peak/Crest/L90, 7-band energy,
   parabolic-interpolated Top-4 peaks with local prominence & harmonics,
   dominant frequency interval [f_low, f_high], SFM, spectral flux,
   transient rate, and syllabic modulation depth.
   ===================================================================== */
(function (root) {
  "use strict";

  const AW = (root.AcousticWorkbench = root.AcousticWorkbench || {});

  const MIN_FREQ = 20;
  const MAX_FREQ = 20000;
  const MIN_DB = -110;
  const MAX_DB = 0;

  const BAND_DEFS = [
    { id: "sub", name: "极低频", range: "20–60", low: 20, high: 60 },
    { id: "low", name: "低频", range: "60–250", low: 60, high: 250 },
    { id: "lowmid", name: "中低频", range: "250–500", low: 250, high: 500 },
    { id: "mid", name: "中频", range: "500–2k", low: 500, high: 2000 },
    { id: "highmid", name: "中高频", range: "2k–4k", low: 2000, high: 4000 },
    { id: "high", name: "高频", range: "4k–8k", low: 4000, high: 8000 },
    { id: "ultra", name: "极高频", range: "8k–20k", low: 8000, high: 20000 }
  ];

  function getBandLabel(freq) {
    for (let i = 0; i < BAND_DEFS.length; i++) {
      if (freq < BAND_DEFS[i].high) return BAND_DEFS[i].name;
    }
    return BAND_DEFS[BAND_DEFS.length - 1].name;
  }

  function clampFiniteDb(val) {
    if (!Number.isFinite(val)) return MIN_DB;
    if (val < MIN_DB) return MIN_DB;
    if (val > MAX_DB) return MAX_DB;
    return val;
  }

  function dbToPower(db) {
    return Math.pow(10, db / 10);
  }

  function powerToDb(pow) {
    if (!Number.isFinite(pow) || pow <= 1e-12) return MIN_DB;
    return Math.max(MIN_DB, Math.min(MAX_DB, 10 * Math.log10(pow)));
  }

  function ampToDbfs(amp) {
    if (!Number.isFinite(amp) || amp <= 1e-6) return MIN_DB;
    return Math.max(MIN_DB, Math.min(0, 20 * Math.log10(amp)));
  }

  function percentile(sortedArr, p) {
    if (!sortedArr.length) return MIN_DB;
    const idx = Math.max(0, Math.min(sortedArr.length - 1, Math.floor((sortedArr.length - 1) * p)));
    return sortedArr[idx];
  }

  function medianOfSlice(values) {
    if (!values.length) return MIN_DB;
    const copy = values.slice().sort((a, b) => a - b);
    const mid = copy.length >> 1;
    return copy.length % 2 === 0 ? (copy[mid - 1] + copy[mid]) * 0.5 : copy[mid];
  }

  class DSPAnalyzer {
    constructor() {
      this.windowSec = 3.0;
      this.sensitivityDb = 6.0;
      this.peakHoldEnabled = true;

      this.subBandsCount = 48;
      this.subBandEdges = [];
      for (let i = 0; i <= this.subBandsCount; i++) {
        const ratio = i / this.subBandsCount;
        this.subBandEdges.push(MIN_FREQ * Math.pow(MAX_FREQ / MIN_FREQ, ratio));
      }

      this.reset();
    }

    reset() {
      this.smoothedSubBands = new Float32Array(this.subBandsCount);
      this.smoothedSubBands.fill(1e-11);
      this.prevMagNorm = null;
      this.peakHoldDb = null;
      this.clampedFreqDb = null;
      this.history = [];
      this.transientTimes = [];
      this.lastTransientMs = -1000;
      this.smoothedLowHz = 80;
      this.smoothedHighHz = 800;
      this.lastRmsSmooth = -80;
      this.meterPeakHoldDb = -100;
      this.meterPeakHoldTime = 0;
      this.prevFlux = 0;
      this.lastFrameMs = 0;
      this.fluxBaseline = 0.04;
      this.bandEnergiesSmooth = new Float32Array(BAND_DEFS.length);
      this.bandEnergiesSmooth.fill(1e-11);
    }

    setWindowSec(sec) {
      this.windowSec = Math.max(0.8, Math.min(10.0, Number(sec) || 3.0));
    }

    setSensitivityDb(db) {
      this.sensitivityDb = Math.max(-20, Math.min(36, Number(db) || 0));
    }

    clearPeakHold() {
      if (this.peakHoldDb) {
        this.peakHoldDb.fill(MIN_DB);
      }
      this.meterPeakHoldDb = -100;
    }

    analyze(rawFreqDb, timeDomain, sampleRate, fftSize, nowMs) {
      const binCount = rawFreqDb.length;
      const binWidth = sampleRate / fftSize;
      const sens = this.sensitivityDb;

      if (!this.clampedFreqDb || this.clampedFreqDb.length !== binCount) {
        this.clampedFreqDb = new Float32Array(binCount);
        this.peakHoldDb = new Float32Array(binCount);
        this.peakHoldDb.fill(MIN_DB);
        this.prevMagNorm = new Float32Array(binCount);
      } else if (!this.prevMagNorm || this.prevMagNorm.length !== binCount) {
        this.prevMagNorm = new Float32Array(binCount);
      }

      // 1. Finite clamping + sensitivity gain offset
      const startBin = Math.max(1, Math.floor(MIN_FREQ / binWidth));
      const endBin = Math.min(binCount - 2, Math.ceil(MAX_FREQ / binWidth));

      let totalPower = 0;
      let logSum = 0;
      let validBins = 0;
      let fluxSum = 0;
      let speechBandPower = 0;
      let harmonicEnergy = 0;
      let weightedFreqSum = 0;
      let globalMaxDb = MIN_DB;
      let globalMaxBin = startBin;

      for (let i = 0; i < binCount; i++) {
        const adj = Math.max(MIN_DB, Math.min(MAX_DB, clampFiniteDb(rawFreqDb[i]) + sens));
        this.clampedFreqDb[i] = adj;
        if (this.peakHoldEnabled) {
          if (adj > this.peakHoldDb[i]) {
            this.peakHoldDb[i] = adj;
          } else {
            // Very gentle peak decay so changing environments remain legible
            this.peakHoldDb[i] = Math.max(adj, this.peakHoldDb[i] - 0.04);
          }
        }
      }

      const eps = 1e-11;
      for (let i = startBin; i <= endBin; i++) {
        const db = this.clampedFreqDb[i];
        const pow = dbToPower(db);
        const mag = Math.sqrt(pow);
        const freq = i * binWidth;

        if (db > globalMaxDb) {
          globalMaxDb = db;
          globalMaxBin = i;
        }

        totalPower += pow;
        weightedFreqSum += freq * pow;
        logSum += Math.log(pow + eps);
        validBins++;

        const prevMag = this.prevMagNorm[i];
        const diff = mag - prevMag;
        if (diff > 0) fluxSum += diff;
        this.prevMagNorm[i] = mag;

        if (freq >= 300 && freq <= 3400) {
          speechBandPower += pow;
        }
      }

      const meanPower = validBins > 0 ? totalPower / validBins : eps;
      const geoMean = validBins > 0 ? Math.exp(logSum / validBins) : eps;
      const spectralFlatness = Math.max(0, Math.min(1, geoMean / (meanPower + eps)));
      const spectralCentroidHz = totalPower > eps ? weightedFreqSum / totalPower : 0;

      // Normalized positive spectral flux
      const spectralFlux = fluxSum / (Math.sqrt(totalPower) + 0.02);

      // 2. Time-domain RMS, Peak, Crest Factor
      let sumSq = 0;
      let peakAmp = 0;
      for (let i = 0; i < timeDomain.length; i++) {
        const s = Number.isFinite(timeDomain[i]) ? timeDomain[i] : 0;
        const abs = Math.abs(s);
        sumSq += s * s;
        if (abs > peakAmp) peakAmp = abs;
      }
      const rawRmsAmp = Math.sqrt(sumSq / Math.max(1, timeDomain.length));
      const rawRmsDbfs = ampToDbfs(rawRmsAmp);
      const rawPeakDbfs = ampToDbfs(peakAmp);
      const rmsDbfs = Math.max(MIN_DB, Math.min(0, rawRmsDbfs + sens));
      const peakDbfs = Math.max(MIN_DB, Math.min(0, rawPeakDbfs + sens));
      const crestDb = Math.max(0, rawPeakDbfs - rawRmsDbfs);

      // Relative SPL estimate (common uncalibrated laptop mic mapping: -6 dBFS ~ 94 dB SPL, adjusted)
      const splEstimate = Math.max(24, Math.min(125, rmsDbfs + 98));

      if (rmsDbfs >= this.meterPeakHoldDb || nowMs - this.meterPeakHoldTime > 1800) {
        this.meterPeakHoldDb = rmsDbfs;
        this.meterPeakHoldTime = nowMs;
      } else {
        this.meterPeakHoldDb = Math.max(rmsDbfs, this.meterPeakHoldDb - 0.18);
      }

      // 3. Seven-band energy aggregation (power domain)
      const bandPowers = new Float64Array(BAND_DEFS.length);
      for (let i = startBin; i <= endBin; i++) {
        const freq = i * binWidth;
        const pow = dbToPower(this.clampedFreqDb[i]);
        for (let b = 0; b < BAND_DEFS.length; b++) {
          if (freq >= BAND_DEFS[b].low && freq < BAND_DEFS[b].high) {
            bandPowers[b] += pow;
            break;
          }
        }
      }

      const bandAlpha = 0.25;
      let totalBandPowerSmooth = 0;
      for (let b = 0; b < BAND_DEFS.length; b++) {
        this.bandEnergiesSmooth[b] =
          this.bandEnergiesSmooth[b] * (1 - bandAlpha) + bandPowers[b] * bandAlpha;
        totalBandPowerSmooth += this.bandEnergiesSmooth[b];
      }

      let dominantBandIdx = 0;
      let maxBandPow = -1;
      const bands = BAND_DEFS.map((def, idx) => {
        const pow = this.bandEnergiesSmooth[idx];
        const sharePct = totalBandPowerSmooth > 1e-11 ? (pow / totalBandPowerSmooth) * 100 : 0;
        if (pow > maxBandPow) {
          maxBandPow = pow;
          dominantBandIdx = idx;
        }
        return {
          id: def.id,
          name: def.name,
          range: def.range,
          low: def.low,
          high: def.high,
          power: pow,
          sharePct,
          db: powerToDb(pow)
        };
      });

      // 4. 48 log-spaced 1/6-octave sub-bands for Dominant Frequency Range [f_low, f_high]
      const subPowers = new Float64Array(this.subBandsCount);
      for (let sb = 0; sb < this.subBandsCount; sb++) {
        const fL = this.subBandEdges[sb];
        const fH = this.subBandEdges[sb + 1];
        const b0 = Math.max(startBin, Math.floor(fL / binWidth));
        const b1 = Math.min(endBin, Math.ceil(fH / binWidth));
        let acc = 0;
        let maxDbInBand = MIN_DB;
        for (let k = b0; k <= b1; k++) {
          const p = dbToPower(this.clampedFreqDb[k]);
          acc += p;
          if (this.clampedFreqDb[k] > maxDbInBand) maxDbInBand = this.clampedFreqDb[k];
        }
        subPowers[sb] = acc;
      }

      let peakSubIdx = 0;
      let peakSubPow = -1;
      let totalSubPow = 0;
      for (let sb = 0; sb < this.subBandsCount; sb++) {
        this.smoothedSubBands[sb] = this.smoothedSubBands[sb] * 0.78 + subPowers[sb] * 0.22;
        totalSubPow += this.smoothedSubBands[sb];
        if (this.smoothedSubBands[sb] > peakSubPow) {
          peakSubPow = this.smoothedSubBands[sb];
          peakSubIdx = sb;
        }
      }

      const thresholdPow = Math.max(peakSubPow * 0.12, totalSubPow * 0.015);
      let leftIdx = peakSubIdx;
      let rightIdx = peakSubIdx;
      let coveredPow = this.smoothedSubBands[peakSubIdx];
      const maxSpanBands = 18; // Prevent absurdly wide caliper on pure white noise

      while (leftIdx > 0 && rightIdx - leftIdx < maxSpanBands) {
        const nextL = this.smoothedSubBands[leftIdx - 1];
        const nextR = rightIdx < this.subBandsCount - 1 ? this.smoothedSubBands[rightIdx + 1] : 0;
        if (Math.max(nextL, nextR) < thresholdPow && coveredPow > totalSubPow * 0.55) break;
        if (nextL >= nextR && nextL >= thresholdPow) {
          leftIdx--;
          coveredPow += nextL;
        } else if (nextR >= thresholdPow) {
          rightIdx++;
          coveredPow += nextR;
        } else {
          break;
        }
      }

      const rawLowHz = this.subBandEdges[leftIdx];
      const rawHighHz = this.subBandEdges[rightIdx + 1];
      this.smoothedLowHz = this.smoothedLowHz * 0.8 + rawLowHz * 0.2;
      this.smoothedHighHz = this.smoothedHighHz * 0.8 + rawHighHz * 0.2;

      const concentrationPct =
        totalSubPow > 1e-11 ? Math.min(99.9, (coveredPow / totalSubPow) * 100) : 0;

      // 5. Parabolic-interpolated Top-4 Peaks with Local Prominence & Harmonic Tagging
      const candidates = [];
      for (let i = startBin + 1; i < endBin - 1; i++) {
        const val = this.clampedFreqDb[i];
        if (val < -92) continue;
        const left = this.clampedFreqDb[i - 1];
        const right = this.clampedFreqDb[i + 1];
        if (val >= left && val > right) {
          const denom = left - 2 * val + right;
          const delta = Math.abs(denom) > 1e-6 ? Math.max(-0.5, Math.min(0.5, (0.5 * (left - right)) / denom)) : 0;
          const exactFreq = (i + delta) * binWidth;
          if (exactFreq < MIN_FREQ || exactFreq > MAX_FREQ) continue;
          candidates.push({ bin: i, freq: exactFreq, db: val });
        }
      }

      candidates.sort((a, b) => b.db - a.db);
      const selectedPeaks = [];
      for (let i = 0; i < candidates.length && selectedPeaks.length < 4; i++) {
        const c = candidates[i];
        const minSep = Math.max(18, c.freq * 0.11);
        let tooClose = false;
        for (let j = 0; j < selectedPeaks.length; j++) {
          if (Math.abs(selectedPeaks[j].freq - c.freq) < minSep) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;

        // Compute local ±1/3 octave median prominence (skipping ±2 immediate bins)
        const lowF = c.freq / 1.26;
        const highF = c.freq * 1.26;
        const nStart = Math.max(startBin, Math.floor(lowF / binWidth));
        const nEnd = Math.min(endBin, Math.ceil(highF / binWidth));
        const neighbors = [];
        for (let k = nStart; k <= nEnd; k++) {
          if (Math.abs(k - c.bin) <= 2) continue;
          neighbors.push(this.clampedFreqDb[k]);
        }
        const localFloor = neighbors.length >= 3 ? medianOfSlice(neighbors) : -95;
        const prominence = Math.max(0, c.db - localFloor);

        selectedPeaks.push({
          rank: selectedPeaks.length + 1,
          freq: c.freq,
          db: c.db,
          prominence,
          bandName: getBandLabel(c.freq),
          harmonicTag: ""
        });
      }

      // Harmonic detection relative to P1 (or lowest strong peak)
      let harmonicCount = 0;
      if (selectedPeaks.length > 0) {
        const f0 = selectedPeaks[0].freq;
        selectedPeaks[0].harmonicTag =
          selectedPeaks[0].prominence >= 10
            ? `主峰 +${selectedPeaks[0].prominence.toFixed(0)}dB`
            : `局部 +${selectedPeaks[0].prominence.toFixed(0)}dB`;

        for (let i = 1; i < selectedPeaks.length; i++) {
          const pk = selectedPeaks[i];
          const ratio = pk.freq / Math.max(1, f0);
          const nearestInt = Math.round(ratio);
          if (nearestInt >= 2 && nearestInt <= 7 && Math.abs(ratio - nearestInt) / nearestInt < 0.035 && pk.prominence >= 6) {
            pk.harmonicTag = `${nearestInt}×谐波 (+${pk.prominence.toFixed(0)}dB)`;
            harmonicCount++;
          } else if (f0 / pk.freq >= 1.93 && f0 / pk.freq <= 2.07 && pk.prominence >= 6) {
            pk.harmonicTag = `0.5×基频候选`;
            harmonicCount++;
          } else {
            pk.harmonicTag =
              pk.prominence >= 12 ? `窄带显著 +${pk.prominence.toFixed(0)}dB` : `宽峰 +${pk.prominence.toFixed(0)}dB`;
          }
        }
      }

      // Tonality / harmonicity score [0..1]
      const topProm = selectedPeaks.length ? selectedPeaks[0].prominence : 0;
      const avgTopProm =
        selectedPeaks.length > 0
          ? selectedPeaks.slice(0, 3).reduce((acc, p) => acc + p.prominence, 0) /
            Math.min(3, selectedPeaks.length)
          : 0;
      harmonicEnergy = Math.max(0, Math.min(1, (topProm / 26) * 0.55 + (avgTopProm / 22) * 0.25 + (harmonicCount / 3) * 0.2));

      // 6. Sliding Window Temporal Statistics (L90, Stationarity, Transient Rate, Speech Envelope)
      const speechDb = powerToDb(speechBandPower);
      this.history.push({
        t: nowMs,
        rms: rmsDbfs,
        rawRms: rawRmsDbfs,
        crest: crestDb,
        flux: spectralFlux,
        speechAmp: Math.sqrt(Math.max(0, speechBandPower)),
        speechDb,
        p1Freq: selectedPeaks.length ? selectedPeaks[0].freq : 0
      });

      const cutoffMs = nowMs - this.windowSec * 1000;
      while (this.history.length > 0 && this.history[0].t < cutoffMs) {
        this.history.shift();
      }

      // Adaptive transient onset detection
      const fluxDelta = spectralFlux - this.prevFlux;
      this.fluxBaseline = this.fluxBaseline * 0.96 + spectralFlux * 0.04;
      const onsetHit =
        nowMs - this.lastTransientMs > 95 &&
        rmsDbfs > -72 &&
        ((spectralFlux > Math.max(0.24, this.fluxBaseline * 2.2) && fluxDelta > 0.08) ||
          (crestDb > 13.5 && rmsDbfs - this.lastRmsSmooth > 4.5));

      if (onsetHit) {
        this.transientTimes.push(nowMs);
        this.lastTransientMs = nowMs;
      }
      this.prevFlux = spectralFlux;
      this.lastRmsSmooth = this.lastRmsSmooth * 0.78 + rmsDbfs * 0.22;

      while (this.transientTimes.length > 0 && this.transientTimes[0] < cutoffMs) {
        this.transientTimes.shift();
      }

      const bufferedSec =
        this.history.length > 1
          ? Math.max(0.1, (this.history[this.history.length - 1].t - this.history[0].t) / 1000)
          : 0.1;

      const rmsArr = this.history.map((h) => h.rms).sort((a, b) => a - b);
      const l90Db = percentile(rmsArr, 0.1);
      const l10Db = percentile(rmsArr, 0.9);
      const dynamicSpreadDb = Math.max(0, l10Db - l90Db);

      const meanRms = this.history.reduce((s, h) => s + h.rms, 0) / Math.max(1, this.history.length);
      const variance =
        this.history.reduce((s, h) => s + (h.rms - meanRms) * (h.rms - meanRms), 0) /
        Math.max(1, this.history.length);
      const levelStdDb = Math.sqrt(variance);

      const stationarityPct = Math.round(Math.max(5, Math.min(99, 100 - levelStdDb * 8.5 - dynamicSpreadDb * 2.2)));
      const transientRate = this.transientTimes.length / Math.max(0.8, bufferedSec);

      // Syllabic envelope modulation depth in speech band (300-3400 Hz)
      const speechAmps = this.history.map((h) => h.speechAmp);
      const speechMean = speechAmps.reduce((a, b) => a + b, 0) / Math.max(1, speechAmps.length);
      let syllabicModDepth = 0;
      let syllabicRateHz = 0;
      if (speechMean > 1e-4 && this.history.length >= 12) {
        const speechStd = Math.sqrt(
          speechAmps.reduce((s, a) => s + (a - speechMean) * (a - speechMean), 0) / speechAmps.length
        );
        syllabicModDepth = Math.max(0, Math.min(1, speechStd / (speechMean + 1e-6)));

        // Estimate dominant envelope crossing rate around speech mean (target human speech ~2-8 Hz)
        let crossings = 0;
        let prevAbove = speechAmps[0] >= speechMean;
        for (let i = 1; i < speechAmps.length; i++) {
          const above = speechAmps[i] >= speechMean;
          if (above !== prevAbove) {
            crossings++;
            prevAbove = above;
          }
        }
        syllabicRateHz = crossings / (2 * bufferedSec);
      }

      // Speech modulation score favoring 1.5 - 8.5 Hz envelope swings
      const rateFit =
        syllabicRateHz >= 1.2 && syllabicRateHz <= 8.5
          ? 1.0
          : syllabicRateHz > 0.5 && syllabicRateHz < 1.2
          ? (syllabicRateHz - 0.5) / 0.7
          : syllabicRateHz > 8.5 && syllabicRateHz <= 12
          ? (12 - syllabicRateHz) / 3.5
          : 0.1;
      const speechModScore = Math.max(0, Math.min(1, syllabicModDepth * 1.15 * rateFit));

      // Spectral morphology label
      let spectralShape = "静谧本底";
      if (rmsDbfs > -78) {
        if (harmonicEnergy > 0.62 && topProm > 16) {
          spectralShape = harmonicCount >= 1 ? "窄带谐波簇" : "窄带单频音调";
        } else if (transientRate > 1.8 && crestDb > 10) {
          spectralShape = "宽频瞬态冲击";
        } else if (speechModScore > 0.42 && bands[3].sharePct > 28) {
          spectralShape = "中频语谱调制";
        } else if (spectralFlatness > 0.42) {
          spectralShape = "白/宽频噪声";
        } else if (bands[0].sharePct + bands[1].sharePct > 55) {
          spectralShape = "低频滚降稳态";
        } else {
          spectralShape = "宽频粉红滚降";
        }
      }

      // Always-available global maximum spectral peak (parabolic sub-bin interpolation)
      let gDelta = 0;
      if (globalMaxBin > startBin && globalMaxBin < endBin) {
        const gL = this.clampedFreqDb[globalMaxBin - 1];
        const gC = this.clampedFreqDb[globalMaxBin];
        const gR = this.clampedFreqDb[globalMaxBin + 1];
        const gDen = gL - 2 * gC + gR;
        if (Math.abs(gDen) > 1e-6) {
          gDelta = Math.max(-0.5, Math.min(0.5, (0.5 * (gL - gR)) / gDen));
        }
      }
      const globalMaxFreq = Math.max(MIN_FREQ, Math.min(MAX_FREQ, (globalMaxBin + gDelta) * binWidth));
      const maxSpectralPeak = {
        freq: globalMaxFreq,
        db: globalMaxDb,
        bandName: getBandLabel(globalMaxFreq),
        prominence: selectedPeaks.length ? selectedPeaks[0].prominence : 0
      };

      const windowMaturity = Math.min(1, bufferedSec / Math.min(2.5, this.windowSec));
      this.lastFrameMs = nowMs;

      return {
        timestampMs: nowMs,
        sampleRate,
        fftSize,
        windowSec: this.windowSec,
        sensitivityDb: this.sensitivityDb,
        freqDb: this.clampedFreqDb,
        peakHoldDb: this.peakHoldDb,
        maxSpectralPeak,
        rmsDbfs,
        rawRmsDbfs,
        peakDbfs,
        rawPeakDbfs,
        meterPeakHoldDb: this.meterPeakHoldDb,
        splEstimate,
        crestDb,
        l90Db,
        l10Db,
        levelStdDb,
        dynamicSpreadDb,
        stationarityPct,
        spectralFlatness,
        spectralCentroidHz,
        spectralFlux,
        harmonicity: harmonicEnergy,
        harmonicCount,
        transientRate,
        syllabicModDepth,
        syllabicRateHz,
        speechModScore,
        dominantRange: {
          lowHz: this.smoothedLowHz,
          highHz: this.smoothedHighHz,
          bandwidthHz: Math.max(0, this.smoothedHighHz - this.smoothedLowHz),
          concentrationPct
        },
        bands,
        dominantBandIdx,
        dominantBand: bands[dominantBandIdx],
        peaks: selectedPeaks,
        spectralShape,
        bufferedSec,
        windowMaturity
      };
    }
  }

  AW.BAND_DEFS = BAND_DEFS;
  AW.MIN_FREQ = MIN_FREQ;
  AW.MAX_FREQ = MAX_FREQ;
  AW.MIN_DB = MIN_DB;
  AW.MAX_DB = MAX_DB;
  AW.DSPAnalyzer = DSPAnalyzer;
})(window);
