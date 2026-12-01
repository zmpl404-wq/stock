/**
 * High-DPI interactive K-Line + MA + Bollinger + Volume + RSI + KD Canvas renderer.
 * Zero external CDN dependencies; supports mouse hover and mobile touch scrubbing.
 */
(function () {
  const MA_COLORS = ["#f59e0b", "#38bdf8", "#a855f7", "#ec4899"];

  class KlineChartRenderer {
    constructor(canvas, tooltipEl) {
      this.canvas = canvas;
      this.tooltipEl = tooltipEl;
      this.data = null;
      this.days = 65;
      this.hoverIdx = null;
      this.options = {
        showMA: true,
        showBB: true,
        showRSI: true,
        showKD: true,
      };
      this._bindEvents();
      window.addEventListener("resize", () => this.draw());
    }

    setData(chartData) {
      this.data = chartData;
      this.hoverIdx = null;
      this.draw();
    }

    setDays(days) {
      this.days = days;
      this.hoverIdx = null;
      this.draw();
    }

    setOptions(opts) {
      this.options = { ...this.options, ...opts };
      this.draw();
    }

    _bindEvents() {
      const updateHover = (clientX) => {
        if (!this.data || !this._sliceLen) return;
        const rect = this.canvas.getBoundingClientRect();
        const x = clientX - rect.left;
        const padLeft = 10;
        const padRight = 58;
        const plotW = Math.max(rect.width - padLeft - padRight, 1);
        const rel = (x - padLeft) / plotW;
        if (rel < 0 || rel > 1) {
          this.hoverIdx = null;
        } else {
          const idx = Math.min(
            this._sliceLen - 1,
            Math.max(0, Math.floor(rel * this._sliceLen))
          );
          this.hoverIdx = idx;
        }
        this.draw();
      };

      this.canvas.addEventListener("mousemove", (e) => updateHover(e.clientX));
      this.canvas.addEventListener("mouseleave", () => {
        this.hoverIdx = null;
        this.draw();
      });
      this.canvas.addEventListener(
        "touchstart",
        (e) => {
          if (e.touches.length > 0) updateHover(e.touches[0].clientX);
        },
        { passive: true }
      );
      this.canvas.addEventListener(
        "touchmove",
        (e) => {
          if (e.touches.length > 0) updateHover(e.touches[0].clientX);
        },
        { passive: true }
      );
    }

    draw() {
      if (!this.data || !this.data.candles || !this.data.candles.length) return;
      const wrap = this.canvas.parentElement;
      const cssW = wrap.clientWidth - 20;
      const cssH = wrap.clientHeight - 16;
      if (cssW <= 0 || cssH <= 0) return;

      const dpr = window.devicePixelRatio || 1;
      this.canvas.width = Math.floor(cssW * dpr);
      this.canvas.height = Math.floor(cssH * dpr);
      this.canvas.style.width = `${cssW}px`;
      this.canvas.style.height = `${cssH}px`;

      const ctx = this.canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const allCandles = this.data.candles;
      const total = allCandles.length;
      const count = Math.min(this.days, total);
      const start = total - count;
      const candles = allCandles.slice(start);
      this._sliceLen = candles.length;

      const ind = this.data.indicators || {};
      const sliceSeries = (arr) => (arr ? arr.slice(start) : new Array(count).fill(null));

      const bbUpper = sliceSeries(ind.bb_upper);
      const bbMid = sliceSeries(ind.bb_mid);
      const bbLower = sliceSeries(ind.bb_lower);
      const rsi = sliceSeries(ind.rsi);
      const kVals = sliceSeries(ind.k);
      const dVals = sliceSeries(ind.d);
      const volMa = sliceSeries(ind.vol_ma);

      const maEntries = Object.entries(ind.mas || {}).map(([p, arr], idx) => ({
        period: p,
        color: MA_COLORS[idx % MA_COLORS.length],
        series: sliceSeries(arr),
      }));

      // Pane geometry
      const padLeft = 10;
      const padRight = 58;
      const plotW = Math.max(cssW - padLeft - padRight, 60);

      const activeSubPanes =
        1 + (this.options.showRSI ? 1 : 0) + (this.options.showKD ? 1 : 0);
      const topMargin = 10;
      const bottomMargin = 22;
      const gap = 8;
      const usableH = cssH - topMargin - bottomMargin - gap * activeSubPanes;

      const subRatio = activeSubPanes === 1 ? 0.22 : activeSubPanes === 2 ? 0.17 : 0.14;
      const mainH = usableH * (1 - subRatio * activeSubPanes);
      const subH = usableH * subRatio;

      let cursorY = topMargin;
      const priceRect = { x: padLeft, y: cursorY, w: plotW, h: mainH };
      cursorY += mainH + gap;

      const volRect = { x: padLeft, y: cursorY, w: plotW, h: subH };
      cursorY += subH + gap;

      let rsiRect = null;
      if (this.options.showRSI) {
        rsiRect = { x: padLeft, y: cursorY, w: plotW, h: subH };
        cursorY += subH + gap;
      }

      let kdRect = null;
      if (this.options.showKD) {
        kdRect = { x: padLeft, y: cursorY, w: plotW, h: subH };
      }

      // Compute price Y bounds
      let minP = Infinity;
      let maxP = -Infinity;
      for (let i = 0; i < count; i++) {
        minP = Math.min(minP, candles[i].low);
        maxP = Math.max(maxP, candles[i].high);
        if (this.options.showBB) {
          if (bbUpper[i] != null) maxP = Math.max(maxP, bbUpper[i]);
          if (bbLower[i] != null) minP = Math.min(minP, bbLower[i]);
        }
        if (this.options.showMA) {
          for (const ma of maEntries) {
            if (ma.series[i] != null) {
              minP = Math.min(minP, ma.series[i]);
              maxP = Math.max(maxP, ma.series[i]);
            }
          }
        }
      }
      if (!isFinite(minP) || !isFinite(maxP) || minP === maxP) {
        minP = (candles[0]?.low || 10) * 0.95;
        maxP = (candles[0]?.high || 10) * 1.05;
      }
      const pPad = (maxP - minP) * 0.06;
      minP -= pPad;
      maxP += pPad;

      const xFor = (i) => padLeft + ((i + 0.5) / count) * plotW;
      const yForPrice = (p) =>
        priceRect.y + priceRect.h - ((p - minP) / (maxP - minP)) * priceRect.h;

      // Grid helper
      const drawPaneBox = (rect, yTicks, labelFmt) => {
        ctx.strokeStyle = "rgba(148,163,184,0.12)";
        ctx.lineWidth = 1;
        ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
        ctx.font = "11px sans-serif";
        ctx.fillStyle = "#8ea0be";
        ctx.textAlign = "left";
        for (const t of yTicks) {
          const y = t.y;
          ctx.beginPath();
          ctx.moveTo(rect.x, y);
          ctx.lineTo(rect.x + rect.w, y);
          ctx.stroke();
          ctx.fillText(labelFmt(t.val), rect.x + rect.w + 5, y + 3.5);
        }
      };

      const priceTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => {
        const val = minP + (maxP - minP) * (1 - r);
        return { val, y: priceRect.y + priceRect.h * r };
      });
      drawPaneBox(priceRect, priceTicks, (v) => v.toFixed(2));

      // Bollinger Band fill & lines
      if (this.options.showBB) {
        ctx.save();
        ctx.beginPath();
        let started = false;
        const validIdx = [];
        for (let i = 0; i < count; i++) {
          if (bbUpper[i] != null && bbLower[i] != null) {
            validIdx.push(i);
            const x = xFor(i);
            const y = yForPrice(bbUpper[i]);
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
          }
        }
        for (let k = validIdx.length - 1; k >= 0; k--) {
          const i = validIdx[k];
          ctx.lineTo(xFor(i), yForPrice(bbLower[i]));
        }
        ctx.closePath();
        ctx.fillStyle = "rgba(56, 189, 248, 0.08)";
        ctx.fill();
        ctx.restore();

        this._drawLine(ctx, bbUpper, xFor, yForPrice, "rgba(56,189,248,0.65)", 1, [4, 3]);
        this._drawLine(ctx, bbMid, xFor, yForPrice, "rgba(148,163,184,0.7)", 1, [2, 2]);
        this._drawLine(ctx, bbLower, xFor, yForPrice, "rgba(56,189,248,0.65)", 1, [4, 3]);
      }

      // Candlesticks (Taiwan: Red = Up/Flat-up, Green = Down)
      const barW = Math.max(2, Math.min(12, (plotW / count) * 0.66));
      for (let i = 0; i < count; i++) {
        const c = candles[i];
        const x = xFor(i);
        const isUp = c.close >= c.open;
        const color = isUp ? "#ef4444" : "#10b981";
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 1.2;

        // Wick
        ctx.beginPath();
        ctx.moveTo(x, yForPrice(c.high));
        ctx.lineTo(x, yForPrice(c.low));
        ctx.stroke();

        // Body
        const yOpen = yForPrice(c.open);
        const yClose = yForPrice(c.close);
        const top = Math.min(yOpen, yClose);
        const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
        ctx.fillRect(x - barW / 2, top, barW, bodyH);
      }

      // Moving Averages
      if (this.options.showMA) {
        for (const ma of maEntries) {
          this._drawLine(ctx, ma.series, xFor, yForPrice, ma.color, 1.4);
        }
        // Legend top-left
        let lx = priceRect.x + 8;
        ctx.font = "11px sans-serif";
        for (const ma of maEntries) {
          ctx.fillStyle = ma.color;
          ctx.fillText(`MA${ma.period}`, lx, priceRect.y + 14);
          lx += 44;
        }
      }

      // Volume pane
      let maxVol = Math.max(...candles.map((c) => c.volume), 1);
      const yForVol = (v) => volRect.y + volRect.h - (v / maxVol) * (volRect.h * 0.9);
      drawPaneBox(
        volRect,
        [{ val: maxVol / 1000, y: volRect.y + 12 }],
        (v) => `${Math.round(v)}張`
      );
      for (let i = 0; i < count; i++) {
        const c = candles[i];
        const x = xFor(i);
        const y = yForVol(c.volume);
        ctx.fillStyle =
          c.close >= c.open ? "rgba(239,68,68,0.62)" : "rgba(16,185,129,0.62)";
        ctx.fillRect(x - barW / 2, y, barW, volRect.y + volRect.h - y);
      }
      this._drawLine(ctx, volMa, xFor, yForVol, "#f59e0b", 1.2);

      // RSI pane
      if (rsiRect) {
        const yForRsi = (v) => rsiRect.y + rsiRect.h - (v / 100) * rsiRect.h;
        drawPaneBox(
          rsiRect,
          [
            { val: 65, y: yForRsi(65) },
            { val: 35, y: yForRsi(35) },
          ],
          (v) => `R${v}`
        );
        this._drawLine(ctx, rsi, xFor, yForRsi, "#38bdf8", 1.4);
        ctx.fillStyle = "#38bdf8";
        ctx.font = "10px sans-serif";
        ctx.fillText("RSI", rsiRect.x + 6, rsiRect.y + 11);
      }

      // KD pane
      if (kdRect) {
        const yForKd = (v) => kdRect.y + kdRect.h - (v / 100) * kdRect.h;
        drawPaneBox(
          kdRect,
          [
            { val: 80, y: yForKd(80) },
            { val: 20, y: yForKd(20) },
          ],
          (v) => `${v}`
        );
        this._drawLine(ctx, kVals, xFor, yForKd, "#f59e0b", 1.4);
        this._drawLine(ctx, dVals, xFor, yForKd, "#a855f7", 1.4);
        ctx.fillStyle = "#f59e0b";
        ctx.font = "10px sans-serif";
        ctx.fillText("K", kdRect.x + 6, kdRect.y + 11);
        ctx.fillStyle = "#a855f7";
        ctx.fillText("D", kdRect.x + 20, kdRect.y + 11);
      }

      // X-axis date labels
      ctx.fillStyle = "#8ea0be";
      ctx.font = "11px sans-serif";
      ctx.textAlign = "center";
      const step = Math.max(1, Math.floor(count / 5));
      for (let i = 0; i < count; i += step) {
        ctx.fillText(candles[i].date.slice(5), xFor(i), cssH - 6);
      }

      // Crosshair & Tooltip
      const activeIdx = this.hoverIdx != null ? this.hoverIdx : count - 1;
      if (this.hoverIdx != null) {
        const cx = xFor(activeIdx);
        ctx.strokeStyle = "rgba(226, 232, 240, 0.45)";
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, topMargin);
        ctx.lineTo(cx, cssH - bottomMargin);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      this._updateTooltip(candles, activeIdx, start, maEntries, bbUpper, bbMid, bbLower, rsi, kVals, dVals);
    }

    _drawLine(ctx, series, xFor, yFor, color, width = 1.2, dash = []) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < series.length; i++) {
        const val = series[i];
        if (val == null) {
          started = false;
          continue;
        }
        const x = xFor(i);
        const y = yFor(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    _updateTooltip(candles, idx, globalOffset, maEntries, bbUpper, bbMid, bbLower, rsi, kVals, dVals) {
      if (!this.tooltipEl || !candles[idx]) return;
      const c = candles[idx];
      const prevC = idx > 0 ? candles[idx - 1].close : (globalOffset > 0 ? this.data.candles[globalOffset - 1].close : c.open);
      const chgPct = prevC ? ((c.close - prevC) / prevC) * 100 : 0;
      const chgCls = chgPct > 0 ? "price-up" : chgPct < 0 ? "price-down" : "price-flat";
      const lots = Math.round(c.volume / 1000).toLocaleString();

      const maTexts = maEntries
        .map((m) => `MA${m.period}:${m.series[idx] != null ? m.series[idx].toFixed(2) : "—"}`)
        .join(" ");

      const rsiText = rsi[idx] != null ? rsi[idx].toFixed(1) : "—";
      const kText = kVals[idx] != null ? kVals[idx].toFixed(1) : "—";
      const dText = dVals[idx] != null ? dVals[idx].toFixed(1) : "—";
      const bbText =
        bbUpper[idx] != null
          ? `BB(${bbLower[idx].toFixed(1)}~${bbUpper[idx].toFixed(1)})`
          : "";

      this.tooltipEl.innerHTML = `
        <span><strong>${c.date}</strong></span>
        <span>開 <b>${c.open}</b></span>
        <span>高 <b>${c.high}</b></span>
        <span>低 <b>${c.low}</b></span>
        <span>收 <b class="${chgCls}">${c.close} (${chgPct >= 0 ? "+" : ""}${chgPct.toFixed(2)}%)</b></span>
        <span>量 <b>${lots}張</b></span>
        <span class="muted">${maTexts}</span>
        <span class="muted">${bbText}</span>
        <span>RSI <b>${rsiText}</b></span>
        <span>K/D <b>${kText}/${dText}</b></span>
      `;
    }
  }

  window.KlineChartRenderer = KlineChartRenderer;
})();
