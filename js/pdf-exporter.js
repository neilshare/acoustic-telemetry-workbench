/* =====================================================================
   Zero-Dependency Offline Client-Side PDF 1.4 Report Exporter
   Renders a crisp A4 acoustic telemetry analysis sheet onto a high-res
   Canvas (preserving CJK typography identically on Windows & macOS with
   zero CDN dependencies) and wraps it into a valid PDF 1.4 binary via
   DCTDecode JPEG XObject + exact byte-offset xref table.
   ===================================================================== */
(function (root) {
  "use strict";

  const AW = (root.AcousticWorkbench = root.AcousticWorkbench || {});

  const PAGE_PX_W = 1488;
  const PAGE_PX_H = 2105; // Exact A4 aspect ratio (595.28 : 841.89)
  const PDF_PT_W = 595.28;
  const PDF_PT_H = 841.89;

  const FONT_DISPLAY = "'Chakra Petch', 'Bahnschrift', 'DIN Alternate', 'Segoe UI Semibold', 'PingFang SC', 'Microsoft YaHei UI', 'Noto Sans SC', sans-serif";
  const FONT_MONO = "'JetBrains Mono', 'Cascadia Mono', 'SF Mono', 'Consolas', 'Menlo', monospace";
  const FONT_BODY = "'Noto Sans SC', 'Microsoft YaHei UI', 'PingFang SC', 'Hiragino Sans GB', 'Segoe UI', sans-serif";

  const COLORS = {
    pageBg: "#f5f7fa",
    cardBg: "#ffffff",
    cardBorder: "#d7e0ea",
    headerBg: "#0b1017",
    scopeBg: "#040608",
    cyan: "#0e9f84",
    cyanBright: "#19f0c2",
    amber: "#d96612",
    gold: "#ffb627",
    crimson: "#d92b4c",
    blue: "#1e72c9",
    inkPrimary: "#111822",
    inkSecondary: "#455365",
    inkMuted: "#6c7b8f",
    warnBg: "#fff6ec",
    warnBorder: "#e89a45",
    warnInk: "#6b3d0b"
  };

  function fmtHzPrecise(hz) {
    if (!Number.isFinite(hz) || hz <= 0) return "-- Hz";
    if (hz >= 1000) return `${(hz / 1000).toFixed(3)} kHz`;
    return `${hz.toFixed(1)} Hz`;
  }

  function fmtHzShort(hz) {
    if (!Number.isFinite(hz) || hz <= 0) return "-- Hz";
    if (hz >= 1000) return `${(hz / 1000).toFixed(2)} kHz`;
    return `${hz.toFixed(0)} Hz`;
  }

  function formatLocalTime(isoStr) {
    const d = isoStr ? new Date(isoStr) : new Date();
    if (Number.isNaN(d.getTime())) return isoStr || "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function stateLabel(captureState) {
    if (captureState === "live") return "采集中快照 LIVE";
    if (captureState === "cal") return "标定测试源 CALIBRATION";
    if (captureState === "frozen") return "已冻结快照 FROZEN";
    return "分析快照 SNAPSHOT";
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function drawCard(ctx, x, y, w, h, fill, border, radius) {
    roundRectPath(ctx, x, y, w, h, radius || 10);
    ctx.fillStyle = fill || COLORS.cardBg;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  // CJK-safe line wrapper: wraps character-by-character so Chinese & English never clip
  function wrapTextLines(ctx, text, maxWidth) {
    const paragraphs = String(text || "").split(/\r?\n/);
    const lines = [];
    for (const para of paragraphs) {
      if (!para) {
        lines.push("");
        continue;
      }
      let current = "";
      for (let i = 0; i < para.length; i++) {
        const ch = para[i];
        const test = current + ch;
        if (ctx.measureText(test).width > maxWidth && current.length > 0) {
          lines.push(current);
          current = ch === " " ? "" : ch;
        } else {
          current = test;
        }
      }
      if (current.length > 0) {
        lines.push(current);
      }
    }
    return lines;
  }

  function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
    const allLines = wrapTextLines(ctx, text, maxWidth);
    const count = maxLines ? Math.min(allLines.length, maxLines) : allLines.length;
    for (let i = 0; i < count; i++) {
      let line = allLines[i];
      if (maxLines && i === count - 1 && allLines.length > maxLines && line.length > 2) {
        line = line.slice(0, -1) + "…";
      }
      ctx.fillText(line, x, y + i * lineHeight);
    }
    return y + count * lineHeight;
  }

  function drawTruncated(ctx, text, x, y, maxWidth) {
    const str = String(text || "");
    if (ctx.measureText(str).width <= maxWidth) {
      ctx.fillText(str, x, y);
      return;
    }
    let out = str;
    while (out.length > 1 && ctx.measureText(out + "…").width > maxWidth) {
      out = out.slice(0, -1);
    }
    ctx.fillText(out + "…", x, y);
  }

  function safeDrawCanvas(ctx, srcCanvas, dx, dy, dw, dh) {
    if (!srcCanvas || !srcCanvas.width || !srcCanvas.height) {
      ctx.fillStyle = "#0c1118";
      ctx.fillRect(dx, dy, dw, dh);
      ctx.fillStyle = "#7a8b9f";
      ctx.font = `500 18px ${FONT_MONO}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("NO CANVAS SNAPSHOT", dx + dw * 0.5, dy + dh * 0.5);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      return;
    }
    ctx.drawImage(srcCanvas, 0, 0, srcCanvas.width, srcCanvas.height, dx, dy, dw, dh);
  }

  function renderReportCanvas(report, canvases, captureState) {
    const canvas = document.createElement("canvas");
    canvas.width = PAGE_PX_W;
    canvas.height = PAGE_PX_H;
    const ctx = canvas.getContext("2d");

    const marginX = 58;
    const contentW = PAGE_PX_W - marginX * 2;
    const snap = report.currentSnapshot || {};

    // Page background
    ctx.fillStyle = COLORS.pageBg;
    ctx.fillRect(0, 0, PAGE_PX_W, PAGE_PX_H);

    // 1. Header Banner (Dark Precision Instrument Header)
    const headerH = 196;
    ctx.fillStyle = COLORS.headerBg;
    ctx.fillRect(0, 0, PAGE_PX_W, headerH);

    // Top phosphor accent strip
    const accentGrad = ctx.createLinearGradient(0, 0, PAGE_PX_W, 0);
    accentGrad.addColorStop(0, COLORS.cyanBright);
    accentGrad.addColorStop(0.55, "#0e9f84");
    accentGrad.addColorStop(0.75, COLORS.gold);
    accentGrad.addColorStop(1, "#ff7a1a");
    ctx.fillStyle = accentGrad;
    ctx.fillRect(0, 0, PAGE_PX_W, 8);

    // Brand code & title
    ctx.fillStyle = COLORS.cyanBright;
    ctx.font = `600 18px ${FONT_DISPLAY}`;
    ctx.fillText("ACOUSTIC TELEMETRY WORKBENCH  //  RT-20200", marginX, 50);

    ctx.fillStyle = "#f2f6fa";
    ctx.font = `700 38px ${FONT_DISPLAY}`;
    ctx.fillText("本地实时音频环境监测分析报告", marginX, 100);

    // State badge on right
    const badgeText = stateLabel(captureState);
    ctx.font = `600 16px ${FONT_MONO}`;
    const badgeW = ctx.measureText(badgeText).width + 34;
    const badgeX = PAGE_PX_W - marginX - badgeW;
    roundRectPath(ctx, badgeX, 34, badgeW, 38, 6);
    ctx.fillStyle = captureState === "cal" ? "rgba(255, 182, 39, 0.16)" : "rgba(25, 240, 194, 0.14)";
    ctx.fill();
    ctx.strokeStyle = captureState === "cal" ? COLORS.gold : COLORS.cyanBright;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = captureState === "cal" ? COLORS.gold : COLORS.cyanBright;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(badgeText, badgeX + badgeW * 0.5, 53);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    // Header metadata strip
    ctx.strokeStyle = "rgba(234, 240, 246, 0.14)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(marginX, 124);
    ctx.lineTo(PAGE_PX_W - marginX, 124);
    ctx.stroke();

    const srKhz = ((snap.sampleRate || 48000) / 1000).toFixed(1);
    const fftSz = snap.fftSize || 4096;
    const winSec = Number.isFinite(snap.windowSec) ? snap.windowSec.toFixed(1) : "3.0";
    const sensVal = Number.isFinite(snap.sensitivityDb) ? snap.sensitivityDb : 0;
    const sensStr = `${sensVal > 0 ? "+" : ""}${sensVal.toFixed(1)} dB`;
    const devLabel = report.device && report.device.label ? report.device.label : "未识别设备";
    const devCat = report.device && report.device.categoryLabel ? report.device.categoryLabel : "音频输入";

    ctx.fillStyle = "#a7b6c8";
    ctx.font = `500 17px ${FONT_BODY}`;
    const devText = devLabel.startsWith(`[${devCat}]`) ? devLabel : `[${devCat}] ${devLabel}`;
    drawTruncated(
      ctx,
      `输入设备: ${devText}`,
      marginX,
      154,
      contentW * 0.62
    );
    ctx.textAlign = "right";
    ctx.font = `500 16px ${FONT_MONO}`;
    ctx.fillText(`导出时间: ${formatLocalTime(report.timestamp)}`, PAGE_PX_W - marginX, 154);

    ctx.textAlign = "left";
    ctx.fillStyle = "#7f92a8";
    ctx.font = `500 15.5px ${FONT_MONO}`;
    ctx.fillText(
      `采样率 ${srKhz} kHz  |  FFT ${fftSz}  |  积分窗口 ${winSec} s  |  灵敏度 ${sensStr}  |  累计监测 ${(report.totalDurationSec || 0).toFixed(1)} s (${report.frameCount || 0} 帧)`,
      marginX,
      180
    );

    // 2. Key Metrics Grid (3 x 2 Cards) — Highlights mandatory metrics prominently
    let cursorY = headerH + 34;
    ctx.fillStyle = COLORS.inkPrimary;
    ctx.font = `700 22px ${FONT_DISPLAY}`;
    ctx.fillText("一、核心声学指标快照", marginX, cursorY);
    ctx.fillStyle = COLORS.inkMuted;
    ctx.font = `500 15px ${FONT_BODY}`;
    ctx.textAlign = "right";
    ctx.fillText("含当前最大峰值 · 峰值对应频率 · 当前频率区间", PAGE_PX_W - marginX, cursorY);
    ctx.textAlign = "left";
    cursorY += 18;

    const gap = 20;
    const cardW = (contentW - gap * 2) / 3;
    const cardH = 128;

    const peakDb = Number.isFinite(snap.primaryPeakDb) ? snap.primaryPeakDb : -110;
    const peakFreq = Number.isFinite(snap.primaryPeakFreqHz) ? snap.primaryPeakFreqHz : 0;
    const instPeak = Number.isFinite(snap.instantTimePeakDbfs) ? snap.instantTimePeakDbfs : -110;
    const lMax = Number.isFinite(report.lMaxDb) ? report.lMaxDb : -110;
    const domLow = Number.isFinite(snap.dominantLowHz) ? snap.dominantLowHz : 0;
    const domHigh = Number.isFinite(snap.dominantHighHz) ? snap.dominantHighHz : 0;
    const bwHz = Number.isFinite(snap.bandwidthHz) ? snap.bandwidthHz : 0;
    const concPct = Number.isFinite(snap.concentrationPct) ? snap.concentrationPct : 0;
    const curRms = Number.isFinite(snap.currentRmsDbfs) ? snap.currentRmsDbfs : -110;
    const curSpl = Number.isFinite(snap.currentSplEstimate) ? snap.currentSplEstimate : 24;
    const inf = report.latestInference || { source: "待分析", confidencePct: 0, confidenceTier: "--" };

    const kpiCards = [
      {
        label: "当前最大峰值 (频谱主峰)",
        value: `${peakDb.toFixed(1)} dB`,
        sub: `瞬时峰值 ${instPeak.toFixed(1)} dBFS  |  会话极值 Lmax ${lMax.toFixed(1)} dBFS`,
        accent: COLORS.amber,
        highlight: true
      },
      {
        label: "峰值对应频率 (P1 主峰)",
        value: fmtHzPrecise(peakFreq),
        sub: `所属频段: ${snap.primaryPeakBand || "--"}  |  局部显著度 +${(snap.primaryPeakProminenceDb || 0).toFixed(1)} dB`,
        accent: COLORS.amber,
        highlight: true
      },
      {
        label: "当前频率区间 (主能量带)",
        value: `${fmtHzShort(domLow)} – ${fmtHzShort(domHigh)}`,
        sub: `带宽 Δf ${fmtHzShort(bwHz)}  |  能量集中度 ${concPct.toFixed(0)}%`,
        accent: COLORS.cyan,
        highlight: true
      },
      {
        label: "当前音量与会话等效声级",
        value: `${curRms.toFixed(1)} dBFS`,
        sub: `估算 ≈ ${curSpl.toFixed(0)} dB SPL*  |  会话 Leq ${(report.leqDb || -110).toFixed(1)} dBFS`,
        accent: COLORS.blue,
        highlight: false
      },
      {
        label: "本底噪声 L90 与声场稳态",
        value: `${(report.l90Db || -110).toFixed(1)} dBFS`,
        sub: `波峰因数 ${(snap.currentCrestDb || 0).toFixed(1)} dB  |  稳态指数 ${snap.currentStationarityPct || 0}%`,
        accent: COLORS.inkSecondary,
        highlight: false
      },
      {
        label: "声源推断与声环境评级",
        value: `${inf.confidencePct}% · ${report.grade ? report.grade.label : "未评级"}`,
        sub: inf.source,
        accent: COLORS.cyan,
        highlight: false
      }
    ];

    for (let i = 0; i < kpiCards.length; i++) {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const cx = marginX + col * (cardW + gap);
      const cy = cursorY + row * (cardH + 16);
      const card = kpiCards[i];

      drawCard(ctx, cx, cy, cardW, cardH, COLORS.cardBg, card.highlight ? "#cbd8e6" : COLORS.cardBorder, 8);
      // Left accent bar
      ctx.fillStyle = card.accent;
      ctx.fillRect(cx, cy + 14, 5, cardH - 28);

      ctx.fillStyle = COLORS.inkMuted;
      ctx.font = `600 15.5px ${FONT_BODY}`;
      ctx.fillText(card.label, cx + 20, cy + 32);

      ctx.fillStyle = card.highlight ? card.accent : COLORS.inkPrimary;
      ctx.font = `700 30px ${FONT_MONO}`;
      drawTruncated(ctx, card.value, cx + 20, cy + 78, cardW - 34);

      ctx.fillStyle = COLORS.inkSecondary;
      ctx.font = `500 13.5px ${FONT_BODY}`;
      drawTruncated(ctx, card.sub, cx + 20, cy + 109, cardW - 34);
    }

    cursorY += cardH * 2 + 16 + 38;

    // 3. Coupled Scope Bay Visual Snapshot
    ctx.fillStyle = COLORS.inkPrimary;
    ctx.font = `700 22px ${FONT_DISPLAY}`;
    ctx.fillText("二、耦合示波舱快照（实时频谱 · 主频游标尺 · 时频瀑布图）", marginX, cursorY);
    cursorY += 18;

    const scopePad = 14;
    const innerW = contentW - scopePad * 2;
    const specSnapH = 262;
    const calSnapH = 44;
    const wfSnapH = 236;
    const scopeFrameH = scopePad * 2 + specSnapH + calSnapH + wfSnapH;

    drawCard(ctx, marginX, cursorY, contentW, scopeFrameH, COLORS.scopeBg, "#1c2735", 10);
    safeDrawCanvas(ctx, canvases && canvases.spectrum, marginX + scopePad, cursorY + scopePad, innerW, specSnapH);
    safeDrawCanvas(ctx, canvases && canvases.caliper, marginX + scopePad, cursorY + scopePad + specSnapH, innerW, calSnapH);
    safeDrawCanvas(ctx, canvases && canvases.waterfall, marginX + scopePad, cursorY + scopePad + specSnapH + calSnapH, innerW, wfSnapH);

    // Subtle hairline separator around caliper
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    ctx.lineWidth = 1;
    ctx.strokeRect(marginX + scopePad, cursorY + scopePad + specSnapH, innerW, calSnapH);

    cursorY += scopeFrameH + 38;

    // 4. Two-Column Spectral Detail (Top-4 Peaks + 7-Band Energy Distribution)
    const halfGap = 24;
    const leftW = (contentW - halfGap) * 0.51;
    const rightW = contentW - halfGap - leftW;
    const detailH = 286;

    // Left: Top-4 Peaks Table
    drawCard(ctx, marginX, cursorY, leftW, detailH, COLORS.cardBg, COLORS.cardBorder, 8);
    ctx.fillStyle = COLORS.inkPrimary;
    ctx.font = `700 20px ${FONT_DISPLAY}`;
    ctx.fillText("三、主要频率峰值 TOP-4", marginX + 22, cursorY + 38);

    const tableX = marginX + 22;
    const tableW = leftW - 44;
    const colOffsets = [0, 62, 200, 300, 392];

    // Table header
    const thY = cursorY + 72;
    ctx.fillStyle = "#edf2f7";
    ctx.fillRect(tableX, thY - 22, tableW, 32);
    ctx.fillStyle = COLORS.inkMuted;
    ctx.font = `600 14px ${FONT_BODY}`;
    ctx.fillText("峰", tableX + colOffsets[0] + 8, thY - 1);
    ctx.fillText("频率", tableX + colOffsets[1], thY - 1);
    ctx.fillText("幅值 (dB)", tableX + colOffsets[2], thY - 1);
    ctx.fillText("频段", tableX + colOffsets[3], thY - 1);
    ctx.fillText("谐波 / 显著度", tableX + colOffsets[4], thY - 1);

    const peaks = report.latestPeaks && report.latestPeaks.length ? report.latestPeaks : [];
    if (!peaks.length) {
      ctx.fillStyle = COLORS.inkMuted;
      ctx.font = `500 15px ${FONT_BODY}`;
      ctx.fillText("当前未检出高于阈值的显著窄带峰值，已记录全局频谱最大值。", tableX + 8, thY + 46);
    } else {
      for (let i = 0; i < Math.min(4, peaks.length); i++) {
        const pk = peaks[i];
        const ry = thY + 38 + i * 44;
        if (i > 0) {
          ctx.strokeStyle = "#e6ecf2";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(tableX, ry - 26);
          ctx.lineTo(tableX + tableW, ry - 26);
          ctx.stroke();
        }
        roundRectPath(ctx, tableX + 4, ry - 18, 38, 24, 4);
        ctx.fillStyle = i === 0 ? "rgba(217, 102, 18, 0.16)" : "#eef2f6";
        ctx.fill();
        ctx.fillStyle = i === 0 ? COLORS.amber : COLORS.inkSecondary;
        ctx.font = `700 14px ${FONT_MONO}`;
        ctx.fillText(`P${pk.rank}`, tableX + 13, ry - 1);

        ctx.fillStyle = COLORS.inkPrimary;
        ctx.font = `600 15px ${FONT_MONO}`;
        ctx.fillText(fmtHzPrecise(pk.freq), tableX + colOffsets[1], ry - 1);
        ctx.fillText(pk.db.toFixed(1), tableX + colOffsets[2], ry - 1);
        ctx.font = `500 14.5px ${FONT_BODY}`;
        ctx.fillText(pk.bandName, tableX + colOffsets[3], ry - 1);
        ctx.fillStyle = COLORS.inkSecondary;
        drawTruncated(ctx, pk.harmonicTag || "--", tableX + colOffsets[4], ry - 1, tableW - colOffsets[4] - 4);
      }
    }

    // Right: 7-Band Energy Distribution
    const rx = marginX + leftW + halfGap;
    drawCard(ctx, rx, cursorY, rightW, detailH, COLORS.cardBg, COLORS.cardBorder, 8);
    ctx.fillStyle = COLORS.inkPrimary;
    ctx.font = `700 20px ${FONT_DISPLAY}`;
    ctx.fillText("四、七频段能量分布", rx + 22, cursorY + 38);

    const bands = report.latestBands || [];
    let maxBandIdx = 0;
    for (let i = 1; i < bands.length; i++) {
      if ((bands[i].sharePct || 0) > (bands[maxBandIdx].sharePct || 0)) maxBandIdx = i;
    }

    const barAreaX = rx + 178;
    const barAreaW = rightW - 310;
    for (let i = 0; i < Math.min(7, bands.length); i++) {
      const b = bands[i];
      const by = cursorY + 72 + i * 29;
      const isDom = i === maxBandIdx;

      ctx.fillStyle = isDom ? COLORS.amber : COLORS.inkPrimary;
      ctx.font = `600 14.5px ${FONT_BODY}`;
      ctx.fillText(`${b.name}`, rx + 22, by);
      ctx.fillStyle = COLORS.inkMuted;
      ctx.font = `500 13px ${FONT_MONO}`;
      ctx.fillText(`${b.range}`, rx + 88, by);

      // Bar track
      ctx.fillStyle = "#e8edf3";
      ctx.fillRect(barAreaX, by - 12, barAreaW, 13);
      const fillW = Math.max(0, Math.min(barAreaW, (barAreaW * Math.min(100, b.sharePct || 0)) / 100));
      ctx.fillStyle = isDom ? "#ff8c24" : "#12b595";
      ctx.fillRect(barAreaX, by - 12, fillW, 13);

      ctx.fillStyle = COLORS.inkPrimary;
      ctx.font = `600 13.5px ${FONT_MONO}`;
      ctx.textAlign = "right";
      ctx.fillText(`${(b.sharePct || 0).toFixed(1)}%`, rx + rightW - 68, by);
      ctx.fillStyle = COLORS.inkMuted;
      ctx.fillText(`${(b.db || -110).toFixed(0)}dB`, rx + rightW - 18, by);
      ctx.textAlign = "left";
    }

    cursorY += detailH + 28;

    // 5. Executive Analysis Summary & Evidence Chain
    const footerReserved = 82;
    const summaryH = PAGE_PX_H - footerReserved - cursorY;
    drawCard(ctx, marginX, cursorY, contentW, summaryH, COLORS.cardBg, COLORS.cardBorder, 8);

    ctx.fillStyle = COLORS.inkPrimary;
    ctx.font = `700 20px ${FONT_DISPLAY}`;
    ctx.fillText("五、简要分析摘要与声源诊断依据", marginX + 24, cursorY + 38);

    let sy = cursorY + 70;
    // Narrative summary block
    const narrBoxH = 122;
    drawCard(ctx, marginX + 24, sy - 16, contentW - 48, narrBoxH, "#f0f5f9", "#d4e0eb", 6);
    ctx.fillStyle = COLORS.cyan;
    ctx.fillRect(marginX + 24, sy - 16, 4, narrBoxH);
    ctx.fillStyle = COLORS.inkPrimary;
    ctx.font = `500 16px ${FONT_BODY}`;
    drawWrappedText(ctx, report.narrative || "暂无综合诊断摘要。", marginX + 44, sy + 16, contentW - 88, 26, 4);
    sy += narrBoxH + 14;

    // Composition summary line
    const compText =
      report.composition && report.composition.length
        ? "会话声源占比: " +
          report.composition
            .slice(0, 5)
            .map((c) => `${c.shortName} ${c.sharePct.toFixed(0)}%`)
            .join("  ·  ") +
          `  |  平均主频聚类: ${fmtHzShort(report.avgDominantLowHz)} – ${fmtHzShort(report.avgDominantHighHz)}`
        : "会话声源占比: 数据积累中";
    ctx.fillStyle = COLORS.inkSecondary;
    ctx.font = `600 14.5px ${FONT_BODY}`;
    drawTruncated(ctx, compText, marginX + 24, sy + 6, contentW - 48);
    sy += 34;

    // Split bottom area: Evidence (left) & Uncertainty (right)
    const boxGap = 22;
    const evW = (contentW - 48 - boxGap) * 0.56;
    const unW = contentW - 48 - boxGap - evW;
    const boxH = Math.max(120, cursorY + summaryH - sy - 22);

    ctx.fillStyle = COLORS.inkPrimary;
    ctx.font = `700 15.5px ${FONT_BODY}`;
    ctx.fillText("量化判断依据", marginX + 24, sy + 4);

    let ey = sy + 30;
    const evidence = (inf && inf.evidence) || [];
    ctx.font = `500 13.8px ${FONT_BODY}`;
    for (let i = 0; i < Math.min(4, evidence.length); i++) {
      if (ey > sy + boxH - 12) break;
      const ev = evidence[i];
      ctx.fillStyle = COLORS.cyan;
      ctx.fillText(`[${ev.tag}]`, marginX + 24, ey);
      ctx.fillStyle = COLORS.inkPrimary;
      ey = drawWrappedText(ctx, ev.text, marginX + 100, ey, evW - 82, 21, 2) + 8;
    }

    // Uncertainty box on right
    const ux = marginX + 24 + evW + boxGap;
    drawCard(ctx, ux, sy - 14, unW, boxH + 14, COLORS.warnBg, COLORS.warnBorder, 6);
    ctx.fillStyle = COLORS.amber;
    ctx.font = `700 15px ${FONT_BODY}`;
    ctx.fillText("不确定性与测量边界说明", ux + 16, sy + 12);

    let uy = sy + 38;
    const uncertainty = (inf && inf.uncertainty) || ["单通道消费级麦克风未经声学计量校准，无法判定声源空间方位。"];
    ctx.fillStyle = COLORS.warnInk;
    ctx.font = `500 13.2px ${FONT_BODY}`;
    for (let i = 0; i < Math.min(4, uncertainty.length); i++) {
      if (uy > sy + boxH - 12) break;
      uy = drawWrappedText(ctx, `• ${uncertainty[i]}`, ux + 16, uy, unW - 32, 20, 2) + 8;
    }

    // 6. Footer & Calibration Disclaimer
    const footerY = PAGE_PX_H - 42;
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(marginX, footerY - 22);
    ctx.lineTo(PAGE_PX_W - marginX, footerY - 22);
    ctx.stroke();

    ctx.fillStyle = COLORS.inkMuted;
    ctx.font = `500 13px ${FONT_BODY}`;
    ctx.fillText(
      "*注：dB SPL 为基于典型消费级麦克风满刻度灵敏度（≈94 dB SPL @ -6 dBFS 叠加增益修正）的相对估算值，未经计量级声级计校准，仅供环境参考。",
      marginX,
      footerY
    );
    ctx.textAlign = "right";
    ctx.font = `600 13px ${FONT_MONO}`;
    ctx.fillText("RT-20200 · PAGE 1 / 1", PAGE_PX_W - marginX, footerY);

    return canvas;
  }

  function asciiBytes(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      out[i] = str.charCodeAt(i) & 0x7f;
    }
    return out;
  }

  function base64ToBytes(b64) {
    const bin = root.atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function buildPdfFromJpegDataUrl(dataUrl, pxW, pxH, docTitle) {
    const commaIdx = dataUrl.indexOf(",");
    const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const jpegBytes = base64ToBytes(b64);

    const chunks = [];
    const offsets = [0]; // Object 0 placeholder
    let cursor = 0;

    function pushBytes(u8) {
      chunks.push(u8);
      cursor += u8.length;
    }
    function pushStr(s) {
      pushBytes(asciiBytes(s));
    }

    // PDF 1.4 Header with binary marker comment (bytes > 127)
    pushBytes(new Uint8Array([
      0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a,
      0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a
    ]));

    // Obj 1: Catalog
    offsets.push(cursor);
    pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    // Obj 2: Pages
    offsets.push(cursor);
    pushStr("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

    // Obj 3: Page (A4 in points: 595.28 x 841.89)
    offsets.push(cursor);
    pushStr(
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_PT_W} ${PDF_PT_H}] ` +
        `/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
    );

    // Obj 4: JPEG Image XObject
    offsets.push(cursor);
    pushStr(
      `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
    );
    pushBytes(jpegBytes);
    pushStr("\nendstream\nendobj\n");

    // Obj 5: Content stream placing image across full A4 sheet
    const contentStream = `q\n${PDF_PT_W} 0 0 ${PDF_PT_H} 0 0 cm\n/Im0 Do\nQ\n`;
    offsets.push(cursor);
    pushStr(
      `5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
    );

    // Obj 6: Info dictionary (ASCII-safe metadata)
    const safeTitle = String(docTitle || "RT-20200 Acoustic Environment Report").replace(/[^\x20-\x7E]/g, " ");
    offsets.push(cursor);
    pushStr(
      `6 0 obj\n<< /Title (${safeTitle}) /Producer (RT-20200 Offline PDF Exporter) >>\nendobj\n`
    );

    // Cross-reference table
    const xrefOffset = cursor;
    const objCount = offsets.length;
    pushStr(`xref\n0 ${objCount}\n`);
    pushStr("0000000000 65535 f \n");
    for (let i = 1; i < objCount; i++) {
      const offStr = String(offsets[i]).padStart(10, "0");
      pushStr(`${offStr} 00000 n \n`);
    }

    // Trailer
    pushStr(
      `trailer\n<< /Size ${objCount} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
    );

    // Concatenate into single Uint8Array
    const total = new Uint8Array(cursor);
    let pos = 0;
    for (const c of chunks) {
      total.set(c, pos);
      pos += c.length;
    }
    return total;
  }

  function generatePdfBytes(report, canvases, captureState) {
    const reportCanvas = renderReportCanvas(report, canvases, captureState);
    const jpegUrl = reportCanvas.toDataURL("image/jpeg", 0.91);
    return buildPdfFromJpegDataUrl(jpegUrl, reportCanvas.width, reportCanvas.height, "RT-20200 Acoustic Report");
  }

  function downloadReport(report, canvases, captureState) {
    const pdfBytes = generatePdfBytes(report, canvases, captureState);
    const blob = new Blob([pdfBytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    a.href = url;
    a.download = `rt20200-acoustic-report-${stamp}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return { filename: a.download, bytes: pdfBytes.length };
  }

  AW.PdfExporter = {
    PAGE_PX_W,
    PAGE_PX_H,
    renderReportCanvas,
    buildPdfFromJpegDataUrl,
    generatePdfBytes,
    downloadReport
  };
})(window);
