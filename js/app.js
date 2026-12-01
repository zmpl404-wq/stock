/**
 * 史塔克 1.0 完全雲端版 (GitHub Pages + Google Apps Script + Google Sheets)
 */
(function () {
  const STORAGE_GAS_KEY = "stark_gas_webapp_url";

  const BUILTIN_PRESETS = [
    {
      id: "builtin-1",
      builtin: true,
      name: "均線之上+量增",
      strategy: {
        logic: "ALL",
        min_match: 2,
        conditions: [
          { group: "ma", rule: "above", ma_type: "monthly" },
          { group: "volume", rule: "surge" },
        ],
      },
    },
    {
      id: "builtin-2",
      builtin: true,
      name: "低檔超賣反彈",
      strategy: {
        logic: "ANY",
        min_match: 1,
        conditions: [
          { group: "rsi", rule: "below_low" },
          { group: "kd", rule: "k_below_30" },
          { group: "bb", rule: "touch_lower" },
        ],
      },
    },
    {
      id: "builtin-3",
      builtin: true,
      name: "均線糾結+量縮",
      strategy: {
        logic: "ALL",
        min_match: 2,
        conditions: [
          { group: "ma", rule: "tangle" },
          { group: "volume", rule: "below_ma" },
        ],
      },
    },
    {
      id: "builtin-4",
      builtin: true,
      name: "布林突破強勢股",
      strategy: {
        logic: "AT_LEAST",
        min_match: 2,
        conditions: [
          { group: "bb", rule: "break_upper" },
          { group: "volume", rule: "above_ma" },
          { group: "change", rule: "above_pct" },
        ],
      },
    },
  ];

  const state = {
    gasUrl: "",
    settings: {},
    logic: "ALL",
    minMatch: 2,
    screenResults: [],
    watchlist: [],
    watchlistMap: new Map(),
    savedStrategies: [],
    currentChartSymbol: null,
    chartRenderer: null,
    activeWatchlistTag: "ALL",
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function toast(msg, type = "info") {
    const container = $("#toast-container");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  function resolveGasUrl() {
    const cfgUrl = (window.STARK_CONFIG && window.STARK_CONFIG.GAS_URL) || "";
    const saved = localStorage.getItem(STORAGE_GAS_KEY) || "";
    return (saved || cfgUrl).trim();
  }

  async function gasCall(action, payload = {}) {
    if (!state.gasUrl) {
      throw new Error("尚未設定 Google Apps Script 連線網址");
    }
    const res = await fetch(state.gasUrl, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, payload }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false && data.error) {
      throw new Error(data.error || `GAS 連線失敗 (${res.status})`);
    }
    return data;
  }

  function formatLots(volShares) {
    if (volShares == null) return "—";
    return Math.round(volShares / 1000).toLocaleString();
  }

  function formatChgClass(chg) {
    if (chg > 0) return "up";
    if (chg < 0) return "down";
    return "flat";
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }

  // ---- Cloud URL Modal ----
  function openCloudModal() {
    $("#input-gas-url").value = state.gasUrl || "";
    $("#cloud-modal").classList.remove("hidden");
  }

  function closeCloudModal() {
    $("#cloud-modal").classList.add("hidden");
  }

  // ---- View & Mobile Navigation ----
  function switchDesktopView(view) {
    $$(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    $$(".view-section").forEach((sec) => sec.classList.toggle("active", sec.id === `view-${view}`));
    if (view === "watchlist" && state.gasUrl) {
      loadWatchlist();
    }
  }

  function switchMobileView(mview) {
    $$(".mnav-btn").forEach((b) => b.classList.toggle("active", b.dataset.mview === mview));
    const layout = $(".screener-layout");

    if (mview === "settings") {
      openSettingsModal();
      return;
    }
    if (mview === "watchlist") {
      switchDesktopView("watchlist");
      return;
    }

    switchDesktopView("screener");
    layout.classList.remove("mobile-focus-strategy", "mobile-focus-results");
    if (mview === "strategy") layout.classList.add("mobile-focus-strategy");
    else if (mview === "results") layout.classList.add("mobile-focus-results");
  }

  // ---- Settings Sync & Labels ----
  function applySettingsToConditionLabels() {
    const s = state.settings;
    if (!s || !s.ma_daily_period) return;

    $("#hint-ma").textContent = `日${s.ma_daily_period} / 周${s.ma_weekly_period} / 月${s.ma_monthly_period} / 季${s.ma_quarterly_period}`;
    const maSelect = $("#ma-type-select");
    maSelect.options[0].text = `日均 (${s.ma_daily_period}日)`;
    maSelect.options[1].text = `周均 (${s.ma_weekly_period}日)`;
    maSelect.options[2].text = `月均 (${s.ma_monthly_period}日)`;
    maSelect.options[3].text = `季均 (${s.ma_quarterly_period}日)`;
    maSelect.options[4].text = `自訂天數`;
    $("#ma-custom-days").value = s.ma_custom_period;

    $("#hint-bb").textContent = `${s.bb_period}日 / ${s.bb_std_mult}倍標準差`;
    $("#hint-rsi").textContent = `${s.rsi_period}日`;
    $("#lbl-rsi-low").textContent = `RSI < ${s.rsi_low}`;
    $("#lbl-rsi-high").textContent = `RSI > ${s.rsi_high}`;

    $("#hint-kd").textContent = `(${s.kd_rsv_period}, ${s.kd_k_smooth}, ${s.kd_d_smooth})`;
    $("#lbl-kd-high").textContent = `K > ${s.kd_high}`;
    $("#lbl-kd-low").textContent = `K < ${s.kd_low}`;
    $("#lbl-kd-pass-high").textContent = `K > ${s.kd_passivate_high} 連${s.kd_passivate_high_days}天`;
    $("#lbl-kd-pass-low").textContent = `K < ${s.kd_passivate_low} 連${s.kd_passivate_low_days}天`;

    $("#hint-vol").textContent = `${s.vol_ma_period}日均量`;
    $("#lbl-vol-above-ma").textContent =
      Number(s.vol_ma_above_mult) === 1
        ? `大於${s.vol_ma_period}日均量`
        : `大於${s.vol_ma_period}日均量${s.vol_ma_above_mult}倍`;
    $("#lbl-vol-below-ma").textContent =
      Number(s.vol_ma_below_mult) === 1
        ? `小於${s.vol_ma_period}日均量`
        : `小於${s.vol_ma_period}日均量${s.vol_ma_below_mult}倍`;
    $("#lbl-vol-surge").textContent = `量增 ≥ 前日${s.vol_surge_mult}倍`;
    $("#lbl-vol-shrink").textContent = `量縮 ≤ 前日1/${s.vol_shrink_mult}倍`;
    $("#lbl-vol-flat").textContent = `變動在 ±${s.vol_flat_mult}倍內`;

    $("#hint-chg").textContent = `大於+${s.chg_above_pct}% / 小於${s.chg_below_pct}%`;
    $("#lbl-chg-above").textContent = `漲幅大於 +${s.chg_above_pct}%`;
    $("#lbl-chg-below").textContent = `漲跌幅小於 ${s.chg_below_pct}%`;
    $("#lbl-chg-drop").textContent = `跌幅小於 ${s.chg_drop_pct}%`;
  }

  function populateSettingsModal() {
    const s = state.settings;
    Object.keys(s).forEach((key) => {
      const el = document.getElementById(`set-${key}`);
      if (!el) return;
      el.value = Array.isArray(s[key]) ? s[key].join(",") : s[key];
    });
  }

  function readSettingsModal() {
    const payload = {};
    Object.keys(state.settings).forEach((key) => {
      const el = document.getElementById(`set-${key}`);
      if (!el) return;
      payload[key] = key === "ma_tangle_periods" ? el.value : Number(el.value);
    });
    return payload;
  }

  function openSettingsModal() {
    populateSettingsModal();
    $("#settings-modal").classList.remove("hidden");
  }

  function closeSettingsModal() {
    $("#settings-modal").classList.add("hidden");
  }

  // ---- Strategy Builder ----
  function getStrategyFromUI() {
    const maType = $("#ma-type-select").value;
    const customDays = Number($("#ma-custom-days").value || state.settings.ma_custom_period || 120);
    const conditions = [];
    $$('.cond-chip input[type="checkbox"]:checked').forEach((chk) => {
      const group = chk.dataset.group;
      const rule = chk.dataset.rule;
      const cond = { group, rule };
      if (group === "ma" && rule !== "tangle") {
        cond.ma_type = maType;
        if (maType === "custom") cond.custom_days = customDays;
      }
      conditions.push(cond);
    });
    return {
      logic: state.logic,
      min_match: Math.max(1, Number($("#input-min-match").value || 1)),
      conditions,
    };
  }

  function updateConditionSummary() {
    const strategy = getStrategyFromUI();
    const count = strategy.conditions.length;
    const summaryEl = $("#active-cond-summary");
    if (count === 0) {
      summaryEl.textContent = "尚未選擇條件（顯示全部股票）";
    } else {
      const logicMap = {
        ALL: "均符合",
        ANY: "任一符合",
        AT_LEAST: `符合 ≥ ${Math.min(strategy.min_match, count)} 項`,
        EXACT: `剛好符合 ${Math.min(strategy.min_match, count)} 項`,
      };
      summaryEl.textContent = `已選 ${count} 個條件 • ${logicMap[strategy.logic]}`;
    }
  }

  function applyStrategyToUI(strategy) {
    $$('.cond-chip input[type="checkbox"]').forEach((c) => { c.checked = false; });
    state.logic = (strategy.logic || "ALL").toUpperCase();
    state.minMatch = Number(strategy.min_match || 2);
    $("#input-min-match").value = state.minMatch;

    $$(".logic-pill").forEach((p) => p.classList.toggle("active", p.dataset.logic === state.logic));
    $("#n-selector").classList.toggle("hidden", state.logic !== "AT_LEAST" && state.logic !== "EXACT");

    (strategy.conditions || []).forEach((cond) => {
      if (cond.group === "ma" && cond.ma_type) {
        $("#ma-type-select").value = cond.ma_type;
        $("#ma-custom-days").classList.toggle("hidden", cond.ma_type !== "custom");
        if (cond.custom_days) $("#ma-custom-days").value = cond.custom_days;
      }
      const chk = $(`.cond-chip input[data-group="${cond.group}"][data-rule="${cond.rule}"]`);
      if (chk) chk.checked = true;
    });
    updateConditionSummary();
  }

  function renderPresets() {
    const container = $("#preset-chips");
    container.innerHTML = "";
    [...BUILTIN_PRESETS, ...state.savedStrategies].forEach((p) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-chip";
      btn.innerHTML = `<span>${p.name}</span>`;
      btn.addEventListener("click", () => {
        applyStrategyToUI(p.strategy);
        runScreen();
      });
      if (!p.builtin) {
        const del = document.createElement("span");
        del.className = "preset-del";
        del.textContent = "×";
        del.addEventListener("click", async (e) => {
          e.stopPropagation();
          await gasCall("strategies_delete", { id: p.id });
          await loadSavedStrategies();
          toast(`已刪除策略「${p.name}」`, "info");
        });
        btn.appendChild(del);
      }
      container.appendChild(btn);
    });
  }

  // ---- Screening & Results ----
  async function runScreen() {
    if (!state.gasUrl) return;
    const strategy = getStrategyFromUI();
    try {
      const data = await gasCall("screen", { strategy });
      state.screenResults = data.results || [];
      $("#stat-total-pool").textContent = data.total_pool ?? 0;
      $("#stat-matched").textContent = data.matched_count ?? 0;
      $("#stat-latest-date").textContent = data.latest_date || "尚無資料";

      $("#no-data-banner").classList.toggle("hidden", Boolean(data.has_data));
      $("#results-table-wrap").classList.toggle("hidden", !data.has_data);
      renderSortedResults();

      if (window.innerWidth <= 767 && data.has_data) {
        switchMobileView("results");
      }
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function getSortedResults() {
    const mode = $("#sort-select").value;
    const list = [...state.screenResults];
    list.sort((a, b) => {
      const sa = a.snapshot || {};
      const sb = b.snapshot || {};
      switch (mode) {
        case "chg_desc": return (sb.change_pct ?? -999) - (sa.change_pct ?? -999);
        case "chg_asc": return (sa.change_pct ?? 999) - (sb.change_pct ?? 999);
        case "vol_desc": return (sb.volume ?? 0) - (sa.volume ?? 0);
        case "rsi_asc": return (sa.rsi ?? 999) - (sb.rsi ?? 999);
        case "k_asc": return (sa.k ?? 999) - (sb.k ?? 999);
        case "code_asc": return a.code.localeCompare(b.code);
        default: return b.match_count - a.match_count || (sb.change_pct ?? -999) - (sa.change_pct ?? -999);
      }
    });
    return list;
  }

  function renderSortedResults() {
    const list = getSortedResults();
    const tbody = $("#results-tbody");
    const cards = $("#results-cards");
    tbody.innerHTML = "";
    cards.innerHTML = "";

    const noData = !$("#no-data-banner").classList.contains("hidden");
    $("#empty-results").classList.toggle("hidden", noData || list.length > 0);

    list.forEach((item) => {
      const snap = item.snapshot || {};
      const chg = Number(snap.change_pct || 0);
      const chgCls = formatChgClass(chg);
      const chgSign = chg > 0 ? "+" : "";
      const isWatched = state.watchlistMap.has(item.symbol) || item.in_watchlist;
      const tagsHtml = (item.matched || []).map((t) => `<span class="match-tag">${t}</span>`).join("");

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>
          <button type="button" class="stock-link" data-open-chart="${item.symbol}">
            <span class="stock-code">${item.code}</span>
            <span class="stock-name">${item.name}</span>
          </button>
        </td>
        <td class="num price-${chgCls}">${snap.close ?? "—"}</td>
        <td class="num"><span class="chg-badge ${chgCls}">${chgSign}${chg.toFixed(2)}%</span></td>
        <td class="num">${formatLots(snap.volume)} <span class="muted">${snap.vol_ratio ? `(${snap.vol_ratio}x)` : ""}</span></td>
        <td class="num">${snap.rsi ?? "—"}</td>
        <td class="num">${snap.k ?? "—"} / ${snap.d ?? "—"}</td>
        <td><div class="match-tags">${item.total_conditions > 0 ? `<span class="match-tag">${item.match_count}/${item.total_conditions}</span>` : ""}${tagsHtml || '<span class="muted">全部顯示</span>'}</div></td>
        <td class="center"><button type="button" class="btn-wl ${isWatched ? "active" : ""}" data-wl-toggle="${item.symbol}">${isWatched ? "★ 已觀察" : "☆ 加入觀察"}</button></td>
      `;
      tbody.appendChild(tr);

      const card = document.createElement("div");
      card.className = "stock-card";
      card.innerHTML = `
        <div class="stock-card-top">
          <button type="button" class="stock-link" data-open-chart="${item.symbol}">
            <span class="stock-code">${item.code} ${item.name}</span>
            <span class="muted">${item.market} • ${snap.date || ""}</span>
          </button>
          <div style="text-align:right">
            <div class="price-${chgCls}" style="font-size:16px">${snap.close ?? "—"}</div>
            <span class="chg-badge ${chgCls}">${chgSign}${chg.toFixed(2)}%</span>
          </div>
        </div>
        <div class="stock-card-metrics">
          <div><span>成交量(張)</span><strong>${formatLots(snap.volume)}</strong></div>
          <div><span>RSI</span><strong>${snap.rsi ?? "—"}</strong></div>
          <div><span>K / D</span><strong>${snap.k ?? "—"}/${snap.d ?? "—"}</strong></div>
        </div>
        <div class="match-tags">${tagsHtml || '<span class="muted">全部顯示</span>'}</div>
        <div class="stock-card-actions">
          <button type="button" class="btn btn-secondary btn-sm btn-kline" data-open-chart="${item.symbol}">📈 查看 K 線圖</button>
          <button type="button" class="btn-wl ${isWatched ? "active" : ""}" data-wl-toggle="${item.symbol}">${isWatched ? "★ 已加入觀察" : "☆ 加入觀察"}</button>
        </div>
      `;
      cards.appendChild(card);
    });
  }

  // ---- Watchlist & Notes ----
  async function loadWatchlist() {
    if (!state.gasUrl) return;
    try {
      const data = await gasCall("watchlist_list");
      state.watchlist = data.items || [];
      state.watchlistMap = new Map(state.watchlist.map((i) => [i.symbol, i]));
      $("#nav-watchlist-count").textContent = state.watchlist.length;
      $("#mnav-wl-count").textContent = state.watchlist.length;
      renderWatchlist();
      renderSortedResults();
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function renderWatchlist() {
    const grid = $("#watchlist-grid");
    const emptyEl = $("#watchlist-empty");
    const q = ($("#watchlist-search").value || "").trim().toLowerCase();
    const tagFilter = state.activeWatchlistTag;

    const filtered = state.watchlist.filter((item) => {
      if (tagFilter !== "ALL" && item.tag !== tagFilter) return false;
      if (q) {
        const hay = `${item.code} ${item.name} ${item.note || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    grid.innerHTML = "";
    emptyEl.classList.toggle("hidden", filtered.length > 0);

    filtered.forEach((item) => {
      const snap = item.snapshot || {};
      const chg = Number(snap.change_pct || 0);
      const chgCls = formatChgClass(chg);
      const chgSign = chg > 0 ? "+" : "";
      const card = document.createElement("div");
      card.className = "wl-card";
      card.innerHTML = `
        <div class="wl-card-head">
          <button type="button" class="stock-link" data-open-chart="${item.symbol}">
            <span class="stock-code">${item.code} ${item.name}</span>
            <span class="muted">更新於 ${(item.updated_at || "").slice(0, 10)}</span>
          </button>
          <div style="text-align:right">
            <span class="wl-tag">${item.tag || "觀察中"}</span>
            <div style="margin-top:4px">
              <strong class="price-${chgCls}">${snap.close ?? "—"}</strong>
              ${snap.close != null ? `<span class="chg-badge ${chgCls}">${chgSign}${chg.toFixed(2)}%</span>` : ""}
            </div>
          </div>
        </div>
        <div class="wl-targets">
          <span>目標價：<b>${item.target_price ?? "未設"}</b></span>
          <span>停損價：<b>${item.stop_loss ?? "未設"}</b></span>
          <span>RSI：<b>${snap.rsi ?? "—"}</b></span>
          <span>K：<b>${snap.k ?? "—"}</b></span>
        </div>
        <div class="wl-note-box">${item.note ? escapeHtml(item.note) : '<span class="muted">尚未填寫筆記，點擊「編輯紀錄」新增</span>'}</div>
        <div class="wl-card-foot">
          <button type="button" class="btn btn-secondary btn-sm" data-open-chart="${item.symbol}">📈 K線圖</button>
          <button type="button" class="btn btn-primary btn-sm" data-edit-note="${item.symbol}">✎ 編輯紀錄</button>
          <button type="button" class="btn btn-danger btn-sm" data-remove-wl="${item.symbol}">移除</button>
        </div>
      `;
      grid.appendChild(card);
    });
  }

  async function toggleWatchlistQuick(symbol) {
    if (state.watchlistMap.has(symbol)) {
      openNoteModal(symbol);
      return;
    }
    const found = state.screenResults.find((r) => r.symbol === symbol);
    await gasCall("watchlist_upsert", {
      symbol,
      code: found?.code,
      name: found?.name,
      tag: "觀察中",
      note: found?.matched?.length ? `策略命中：${found.matched.join("、")}` : "",
    });
    await loadWatchlist();
    toast(`已將 ${found?.code || symbol} 加入觀察清單`, "success");
    if (state.currentChartSymbol === symbol) updateChartWatchlistBtn(symbol);
  }

  function openNoteModal(symbol) {
    const item = state.watchlistMap.get(symbol);
    const found = state.screenResults.find((r) => r.symbol === symbol);
    $("#note-symbol").value = symbol;
    $("#note-modal-title").textContent = `記錄 ${item?.code || found?.code || symbol} ${item?.name || found?.name || ""}`;
    $("#note-tag").value = item?.tag || "觀察中";
    $("#note-target").value = item?.target_price ?? "";
    $("#note-stop").value = item?.stop_loss ?? "";
    $("#note-text").value = item?.note ?? "";
    $("#btn-delete-note").classList.toggle("hidden", !item);
    $("#note-modal").classList.remove("hidden");
  }

  function closeNoteModal() {
    $("#note-modal").classList.add("hidden");
  }

  // ---- K-Line Chart Modal ----
  function updateChartWatchlistBtn(symbol) {
    const btn = $("#btn-chart-watchlist");
    const watched = state.watchlistMap.has(symbol);
    btn.textContent = watched ? "★ 編輯觀察筆記" : "☆ 加入觀察清單";
    btn.classList.toggle("btn-primary", !watched);
    btn.classList.toggle("btn-secondary", watched);
  }

  async function openChartModal(symbol) {
    try {
      const data = await gasCall("chart", { symbol });
      state.currentChartSymbol = symbol;
      const meta = data.meta || {};
      const snap = data.snapshot || {};
      const chg = Number(snap.change_pct || 0);
      const chgCls = formatChgClass(chg);
      const chgSign = chg > 0 ? "+" : "";

      $("#chart-title").textContent = `${meta.code || symbol} ${meta.name || ""}`;
      $("#chart-price-meta").innerHTML = `
        <span class="price-${chgCls}" style="font-size:15px">${snap.close ?? "—"}</span>
        <span class="chg-badge ${chgCls}">${chgSign}${snap.change ?? 0} (${chgSign}${chg.toFixed(2)}%)</span>
        <span class="muted">最新日：${snap.date || "—"}</span>
        <span class="muted">量：${formatLots(snap.volume)}張</span>
      `;
      updateChartWatchlistBtn(symbol);

      $("#chart-modal").classList.remove("hidden");
      if (!state.chartRenderer) {
        state.chartRenderer = new window.KlineChartRenderer($("#kline-canvas"), $("#chart-tooltip-bar"));
      }
      state.chartRenderer.setData(data);
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function closeChartModal() {
    $("#chart-modal").classList.add("hidden");
  }

  // ---- Stock Search & Sync ----
  let searchTimer = null;
  async function handleSearchInput() {
    const q = $("#stock-search-input").value.trim();
    const dd = $("#search-dropdown");
    if (!q || !state.gasUrl) {
      dd.classList.add("hidden");
      return;
    }
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      try {
        const data = await gasCall("stocks_search", { q, limit: 12 });
        const items = data.items || [];
        if (!items.length) {
          dd.classList.add("hidden");
          return;
        }
        dd.innerHTML = items.map((it) => `
          <div class="search-item" data-pick-stock="${it.symbol}">
            <span><strong>${it.code}</strong> ${it.name}</span>
            <span class="muted">${it.market}${it.in_pool ? " • 已在池中" : ""}</span>
          </div>`).join("");
        dd.classList.remove("hidden");
      } catch {
        dd.classList.add("hidden");
      }
    }, 240);
  }

  async function addStockFromInput(customQuery) {
    const query = (customQuery || $("#stock-search-input").value || "").trim();
    if (!query) return toast("請輸入股票代碼或名稱", "info");
    $("#search-dropdown").classList.add("hidden");
    const btn = $("#btn-add-stock");
    btn.disabled = true;
    btn.textContent = "處理中...";
    try {
      const res = await gasCall("stocks_add", { query });
      toast(`已加入 ${res.stock.code} ${res.stock.name} 並更新最新股價`, "success");
      $("#stock-search-input").value = "";
      await runScreen();
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "+ 加入";
    }
  }

  async function syncDailyPrices() {
    if (!state.gasUrl) return openCloudModal();
    const btn = $("#btn-sync-prices");
    const icon = btn.querySelector(".sync-icon");
    const txt = btn.querySelector(".sync-text");
    btn.disabled = true;
    icon.classList.add("spinning");
    txt.textContent = "更新中...";
    try {
      const res = await gasCall("sync");
      toast(`同步完成！成功更新 ${res.success}/${res.total} 檔（台股名錄 ${res.tw_directory_count} 檔）`, "success");
      await runScreen();
      if ($("#view-watchlist").classList.contains("active")) await loadWatchlist();
    } catch (err) {
      toast(`同步失敗：${err.message}`, "error");
    } finally {
      btn.disabled = false;
      icon.classList.remove("spinning");
      txt.textContent = "更新股價";
    }
  }

  async function loadSavedStrategies() {
    if (!state.gasUrl) return renderPresets();
    try {
      const data = await gasCall("strategies_list");
      state.savedStrategies = data.items || [];
      renderPresets();
    } catch {
      renderPresets();
    }
  }

  async function bootstrapCloudData() {
    if (!state.gasUrl) {
      $("#cloud-setup-banner").classList.remove("hidden");
      renderPresets();
      return;
    }
    $("#cloud-setup-banner").classList.add("hidden");
    try {
      const sData = await gasCall("settings_get");
      state.settings = sData.settings;
      applySettingsToConditionLabels();
      await Promise.all([loadWatchlist(), loadSavedStrategies()]);
      updateConditionSummary();
      await runScreen();
    } catch (err) {
      toast(`無法連線到 GAS：${err.message}`, "error");
    }
  }

  // ---- Events ----
  function bindEvents() {
    $$(".nav-tab").forEach((tab) => tab.addEventListener("click", () => switchDesktopView(tab.dataset.view)));
    $$(".mnav-btn").forEach((btn) => btn.addEventListener("click", () => switchMobileView(btn.dataset.mview)));
    $("#btn-toggle-strategy").addEventListener("click", () => switchMobileView("results"));

    $$(".logic-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        $$(".logic-pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.logic = pill.dataset.logic;
        $("#n-selector").classList.toggle("hidden", state.logic !== "AT_LEAST" && state.logic !== "EXACT");
        updateConditionSummary();
      });
    });

    $("#btn-n-dec").addEventListener("click", () => {
      $("#input-min-match").value = Math.max(1, Number($("#input-min-match").value) - 1);
      updateConditionSummary();
    });
    $("#btn-n-inc").addEventListener("click", () => {
      $("#input-min-match").value = Number($("#input-min-match").value) + 1;
      updateConditionSummary();
    });
    $("#input-min-match").addEventListener("change", updateConditionSummary);
    $("#ma-type-select").addEventListener("change", (e) => {
      $("#ma-custom-days").classList.toggle("hidden", e.target.value !== "custom");
    });
    $$('.cond-chip input[type="checkbox"]').forEach((c) => c.addEventListener("change", updateConditionSummary));

    $("#btn-run-screen").addEventListener("click", runScreen);
    $("#btn-clear-conditions").addEventListener("click", () => {
      applyStrategyToUI({ logic: "ALL", min_match: 2, conditions: [] });
      runScreen();
    });
    $("#sort-select").addEventListener("change", renderSortedResults);

    $("#btn-save-strategy").addEventListener("click", async () => {
      const strategy = getStrategyFromUI();
      if (!strategy.conditions.length) return toast("請先勾選至少一個篩選條件", "info");
      const name = prompt("請輸入此策略組合的名稱：", "我的自訂策略");
      if (!name) return;
      try {
        await gasCall("strategies_save", { name, strategy });
        await loadSavedStrategies();
        toast(`已儲存策略「${name}」`, "success");
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.addEventListener("click", (e) => {
      const chartTarget = e.target.closest("[data-open-chart]");
      if (chartTarget) return openChartModal(chartTarget.dataset.openChart);
      const wlToggle = e.target.closest("[data-wl-toggle]");
      if (wlToggle) return toggleWatchlistQuick(wlToggle.dataset.wlToggle);
      const editNote = e.target.closest("[data-edit-note]");
      if (editNote) return openNoteModal(editNote.dataset.editNote);
      const removeWl = e.target.closest("[data-remove-wl]");
      if (removeWl) {
        gasCall("watchlist_delete", { symbol: removeWl.dataset.removeWl })
          .then(() => loadWatchlist())
          .then(() => toast("已從觀察清單移除", "info"))
          .catch((err) => toast(err.message, "error"));
        return;
      }
      const pickStock = e.target.closest("[data-pick-stock]");
      if (pickStock) return addStockFromInput(pickStock.dataset.pickStock);
      if (!e.target.closest(".search-box")) $("#search-dropdown").classList.add("hidden");
    });

    $("#stock-search-input").addEventListener("input", handleSearchInput);
    $("#stock-search-input").addEventListener("keydown", (e) => { if (e.key === "Enter") addStockFromInput(); });
    $("#btn-add-stock").addEventListener("click", () => addStockFromInput());
    $("#btn-sync-prices").addEventListener("click", syncDailyPrices);
    $("#btn-banner-sync").addEventListener("click", syncDailyPrices);

    // Cloud URL modal
    $("#btn-open-cloud").addEventListener("click", openCloudModal);
    $("#btn-banner-cloud").addEventListener("click", openCloudModal);
    $("#btn-close-cloud").addEventListener("click", closeCloudModal);
    $("#btn-cancel-cloud").addEventListener("click", closeCloudModal);
    $("#btn-save-cloud").addEventListener("click", async () => {
      const url = $("#input-gas-url").value.trim();
      if (!url || !url.startsWith("https://")) {
        return toast("請輸入有效的 https://script.google.com/... 網址", "error");
      }
      state.gasUrl = url;
      localStorage.setItem(STORAGE_GAS_KEY, url);
      try {
        await gasCall("health");
        closeCloudModal();
        toast("Google Apps Script 連線成功！", "success");
        await bootstrapCloudData();
      } catch (err) {
        toast(`連線測試失敗：${err.message}`, "error");
      }
    });

    // Settings modal
    $("#btn-open-settings").addEventListener("click", openSettingsModal);
    $("#btn-close-settings").addEventListener("click", closeSettingsModal);
    $("#btn-cancel-settings").addEventListener("click", closeSettingsModal);
    $("#btn-save-settings").addEventListener("click", async () => {
      try {
        const res = await gasCall("settings_save", readSettingsModal());
        state.settings = res.settings;
        applySettingsToConditionLabels();
        closeSettingsModal();
        toast("參數設定已儲存至 Google 試算表", "success");
        await runScreen();
      } catch (err) {
        toast(err.message, "error");
      }
    });
    $("#btn-reset-settings").addEventListener("click", async () => {
      try {
        const res = await gasCall("settings_reset");
        state.settings = res.settings;
        populateSettingsModal();
        applySettingsToConditionLabels();
        toast("已恢復預設參數", "info");
        await runScreen();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    // Chart modal
    $("#btn-close-chart").addEventListener("click", closeChartModal);
    $("#btn-chart-watchlist").addEventListener("click", () => {
      if (!state.currentChartSymbol) return;
      if (state.watchlistMap.has(state.currentChartSymbol)) openNoteModal(state.currentChartSymbol);
      else toggleWatchlistQuick(state.currentChartSymbol);
    });
    $$(".range-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        $$(".range-pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        if (state.chartRenderer) state.chartRenderer.setDays(Number(pill.dataset.days));
      });
    });
    ["chk-show-ma", "chk-show-bb", "chk-show-rsi", "chk-show-kd"].forEach((id) => {
      document.getElementById(id).addEventListener("change", () => {
        if (!state.chartRenderer) return;
        state.chartRenderer.setOptions({
          showMA: $("#chk-show-ma").checked,
          showBB: $("#chk-show-bb").checked,
          showRSI: $("#chk-show-rsi").checked,
          showKD: $("#chk-show-kd").checked,
        });
      });
    });

    // Note modal
    $("#btn-close-note").addEventListener("click", closeNoteModal);
    $("#btn-cancel-note").addEventListener("click", closeNoteModal);
    $("#btn-save-note").addEventListener("click", async () => {
      const symbol = $("#note-symbol").value;
      try {
        await gasCall("watchlist_upsert", {
          symbol,
          tag: $("#note-tag").value,
          target_price: $("#note-target").value || null,
          stop_loss: $("#note-stop").value || null,
          note: $("#note-text").value,
        });
        closeNoteModal();
        await loadWatchlist();
        if (state.currentChartSymbol === symbol) updateChartWatchlistBtn(symbol);
        toast("觀察紀錄已儲存至試算表", "success");
      } catch (err) {
        toast(err.message, "error");
      }
    });
    $("#btn-delete-note").addEventListener("click", async () => {
      const symbol = $("#note-symbol").value;
      try {
        await gasCall("watchlist_delete", { symbol });
        closeNoteModal();
        await loadWatchlist();
        if (state.currentChartSymbol === symbol) updateChartWatchlistBtn(symbol);
        toast("已從觀察清單移除", "info");
      } catch (err) {
        toast(err.message, "error");
      }
    });

    $$("#watchlist-tag-filters .tag-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        $$("#watchlist-tag-filters .tag-pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.activeWatchlistTag = pill.dataset.tag;
        renderWatchlist();
      });
    });
    $("#watchlist-search").addEventListener("input", renderWatchlist);

    $$(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.add("hidden");
      });
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    state.gasUrl = resolveGasUrl();
    bootstrapCloudData();
  });
})();
