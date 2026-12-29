/* 三角洲数据展示平台 · 前端
   所有数据经同源 /api/* 代理取得，浏览器不接触 API 密钥。 */

const NAV = [
  {
    group: "行情",
    items: [
      { id: "market", title: "交易大盘", ico: "M3 13h4v8H3zM10 7h4v14h-4zM17 3h4v18h-4z" },
      { id: "trade", title: "交易行", ico: "M4 6h16M4 12h16M4 18h10" },
      { id: "ammo", title: "弹药行情", ico: "M7 4h10v4H7zM6 8h12l-2 12H8z" },
      { id: "preparedness", title: "战备值", ico: "M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" },
    ],
  },
  {
    group: "关于",
    items: [
      { id: "about", title: "接口与部署", ico: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 8h.01M11 12h2v5h-2z" },
    ],
  },
];

const TITLES = {
  market: "交易大盘",
  trade: "交易行",
  ammo: "弹药行情",
  preparedness: "战备值",
  about: "接口与部署",
};

const CATEGORIES = [
  { value: "", label: "全部" },
  { value: "collection", label: "收集品" },
  { value: "protect", label: "护甲" },
  { value: "helmet", label: "头盔" },
  { value: "backpack", label: "背包" },
  { value: "weapon", label: "武器" },
];

const state = {
  view: "market",
  keyword: "",
  page: 1,
  size: 50,
  category: "",
  sort: "",
  order: "desc",
  pageSort: "",
  pageOrder: "desc",
  ammoGrade: "",
  prepCategory: "",
  cost: 0,
  balance: "",
  loading: false,
};

/* ---------------- 基础工具 ---------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(url) {
  const s = String(url || "");
  return /^https?:\/\//i.test(s) ? s : "";
}

function fmtInt(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  return v.toLocaleString("zh-CN");
}

function fmtMoney(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || n === null || n === "") return "—";
  if (Math.abs(v) >= 1e8) return (v / 1e8).toFixed(2) + "亿";
  if (Math.abs(v) >= 1e4) return (v / 1e4).toFixed(v >= 1e6 ? 1 : 2) + "万";
  return v.toLocaleString("zh-CN");
}

function fmtPct(n, text) {
  if (text) return text;
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  return (v > 0 ? "+" : "") + v.toFixed(2) + "%";
}

function deltaClass(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v === 0) return "flat";
  return v > 0 ? "up" : "down";
}

function thumb(url, name) {
  const src = safeUrl(url);
  const proxied = src ? `/img?u=${encodeURIComponent(src)}` : "";
  const fallback = `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34"><rect width="34" height="34" rx="7" fill="#e9edf3"/><text x="17" y="22" font-size="13" fill="#8b97a8" text-anchor="middle">${esc((name || "?").slice(0, 1))}</text></svg>`
  )}`;
  return `<img class="thumb" src="${esc(proxied || fallback)}" alt="" loading="lazy"
    onerror="this.onerror=null;this.src='${fallback}'">`;
}

function gradeTag(grade) {
  const g = String(grade || "").trim();
  if (!g || g === "0") return `<span class="muted">—</span>`;
  if (!/^\d$/.test(g)) return `<span class="tag">${esc(g)}</span>`;
  return `<span class="grade g${esc(g)}">${esc(g)}</span>`;
}

function rangeBar(range, current) {
  if (!range || !Number.isFinite(Number(range.min)) || !Number.isFinite(Number(range.max))) return "—";
  const min = Number(range.min);
  const max = Number(range.max);
  const cur = Number(current);
  const span = max - min || 1;
  const pct = Math.min(100, Math.max(0, ((cur - min) / span) * 100));
  return `<span class="range-bar" title="最低 ${fmtMoney(min)} · 最高 ${fmtMoney(max)}"><i style="left:${pct.toFixed(1)}%"></i></span>`;
}

/* ---------------- 数据请求 ---------------- */
const MESSAGES = {
  401: "密钥无效：请在 config.json 或环境变量 YUNMAKU_API_KEY 里填写有效的 API 密钥",
  402: "点数不足：请到云码库控制台充值后再试",
  403: "接口未开放：需在云码库后台「计费规则」登记该接口，或把「未登记接口的调用」切成按点放行",
  429: "请求过于频繁，请稍后再试",
  500: "数据服务返回异常，请稍后再试",
  502: "数据服务暂时不可用，请检查网络或稍后再试",
};

async function api(route, params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== "" && v !== null && v !== undefined) qs.set(k, v);
  });
  const url = `/api/${route}` + (qs.toString() ? `?${qs}` : "");
  let resp;
  try {
    resp = await fetch(url, { headers: { Accept: "application/json" } });
  } catch (e) {
    throw new Error("无法连接本地服务，请确认 app.py 仍在运行");
  }
  const cost = Number(resp.headers.get("X-Cost") || 0);
  const balance = resp.headers.get("X-Balance") || "";
  if (cost || balance) {
    state.cost += cost || 0;
    if (balance) state.balance = balance;
    paintCost();
  }
  let payload = null;
  try {
    payload = await resp.json();
  } catch (e) {
    throw new Error(MESSAGES[resp.status] || `请求失败（${resp.status}）`);
  }
  if (!resp.ok || (payload && payload.code && payload.code >= 400)) {
    const status = payload && payload.code ? payload.code : resp.status;
    throw new Error(MESSAGES[status] || (payload && payload.message) || `请求失败（${status}）`);
  }
  return { data: payload.data || {}, meta: payload, cached: resp.headers.get("X-Cache") === "hit" };
}

function paintCost() {
  const el = $("#cost-line");
  if (!el) return;
  const parts = [];
  if (state.cost) parts.push(`本次消耗 <b>${fmtInt(state.cost)}</b> 点`);
  if (state.balance !== "") parts.push(`余额 <b>${fmtInt(state.balance)}</b> 点`);
  el.innerHTML = parts.join(" · ") || "";
}

/* ---------------- 渲染：外壳 ---------------- */
function renderNav() {
  const nav = $("#nav");
  nav.innerHTML = NAV.map((group) => `
    <div class="nav-group">${esc(group.group)}</div>
    ${group.items.map((item) => `
      <button class="nav-item${item.id === state.view ? " active" : ""}" data-view="${item.id}">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
          stroke-linecap="round" stroke-linejoin="round"><path d="${item.ico}"/></svg>
        <span>${esc(item.title)}</span>
      </button>`).join("")}
  `).join("");
  $$("#nav .nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      location.hash = `#/${btn.dataset.view}`;
      document.body.classList.remove("nav-open");
    });
  });
}

function setTitle(text) {
  $("#page-title").textContent = text;
  document.title = `${text} · 三角洲数据展示平台`;
}

function showError(root, message) {
  root.innerHTML = `
    <div class="notice">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>
      <div><div class="t">数据没有拿到</div><div class="d">${esc(message)}</div></div>
    </div>`;
}

/* ---------------- 视图：交易大盘 ---------------- */
async function viewMarket(root) {
  setTitle(TITLES.market);
  root.innerHTML = `
    <div class="kpis">
      ${[1, 2, 3].map(() => `<div class="card kpi"><div class="skeleton" style="width:52%"></div>
        <div class="skeleton" style="width:72%;height:22px;margin-top:10px"></div></div>`).join("")}
    </div>
    <div class="idx-grid" id="idx-grid" style="margin-top:12px"></div>
    <div class="card" id="drop-card" style="margin-top:12px">
      <div class="card-head"><h2>今日跌幅</h2><span class="sub right">按今日涨跌幅排序</span></div>
      <div class="empty">加载中…</div>
    </div>`;

  const [drop, ammo] = await Promise.all([
    api("trade", { page_size: 60, sort: "today_change", order: "asc" }),
    api("ammo", { page_size: 1 }),
  ]);

  const dropData = drop.data || {};
  const ammoData = ammo.data || {};
  const dropItems = (dropData.items || []).filter((i) => Number(i.today_change) < 0).slice(0, 10);
  const latest = dropData.generated_at || ammoData.generated_at || "—";

  $(".kpis", root).innerHTML = `
    <div class="card kpi"><div class="label">交易行在售</div>
      <div class="value">${fmtInt(dropData.total)}<small>件</small></div>
      <div class="foot">含全部品类与品相</div></div>
    <div class="card kpi"><div class="label">弹药种类</div>
      <div class="value">${fmtInt(ammoData.total)}<small>种</small></div>
      <div class="foot">按口径与等级覆盖</div></div>
    <div class="card kpi"><div class="label">最近更新</div>
      <div class="value" style="font-size:18px">${esc(latest)}</div>
      <div class="foot">${drop.cached || ammo.cached ? "命中本地缓存" : "刚刚同步"}</div></div>`;

  renderIndices($("#idx-grid", root), ammoData.indices || []);

  $("#drop-card", root).innerHTML = `
    <div class="card-head"><h2>今日跌幅</h2><span class="sub right">按今日涨跌幅排序</span></div>
    ${dropItems.length ? `<div class="table-wrap"><table class="table">
      <thead><tr><th>物品</th><th class="right">现价</th><th>7 日区间</th><th class="right">今日</th></tr></thead>
      <tbody>${dropItems.map((i) => `
        <tr>
          <td><div class="cell-item">${thumb(i.icon_url, i.name)}
            <div style="min-width:0"><div class="name">${esc(i.name)}</div>
              <div class="meta">${esc(i.category_cn || "")}</div></div></div></td>
          <td class="num">${fmtMoney(i.current_price)}</td>
          <td>${rangeBar(i.seven_day_range, i.current_price)}</td>
          <td class="right"><span class="delta ${deltaClass(i.today_change)}">${esc(fmtPct(i.today_change, i.today_change_text))}</span></td>
        </tr>`).join("")}
      </tbody></table></div>` : `<div class="empty">暂无跌幅数据</div>`}`;
}

function renderIndices(box, indices) {
  if (!box) return;
  if (!indices.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = indices.map((idx, i) => {
    const chg = Number(idx.latest.change_pct);
    return `<div class="card idx">
      <div class="name">${esc(idx.title)}</div>
      <div class="val">${idx.latest.index_value.toFixed(2)}</div>
      <div class="sub"><span class="delta ${deltaClass(chg)}">${fmtPct(chg)}</span>
        <span class="muted" style="margin-left:6px">${esc(idx.latest.time)}</span></div>
      <canvas data-idx="${i}"></canvas>
    </div>`;
  }).join("");
  $$("canvas[data-idx]", box).forEach((cv) => {
    const idx = indices[Number(cv.dataset.idx)];
    drawSpark(cv, (idx.series || []).map((p) => Number(p.index_value)), Number(idx.latest.change_pct) >= 0);
  });
}

function drawSpark(canvas, values, up) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 200;
  const h = canvas.clientHeight || 42;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  const pts = values.filter((v) => Number.isFinite(v));
  if (pts.length < 2) return;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const pad = 3;
  const stroke = up ? getVar("--up") : getVar("--down");
  ctx.beginPath();
  pts.forEach((v, i) => {
    const x = pad + (i / (pts.length - 1)) * (w - pad * 2);
    const y = pad + (1 - (v - min) / span) * (h - pad * 2);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  ctx.stroke();
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, hexToRgba(stroke, 0.18));
  grad.addColorStop(1, hexToRgba(stroke, 0));
  ctx.lineTo(w - pad, h);
  ctx.lineTo(pad, h);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
}

function getVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#2470c4";
}

function hexToRgba(color, alpha) {
  const hex = color.replace("#", "");
  if (hex.length === 3) {
    const r = parseInt(hex[0] + hex[0], 16);
    const g = parseInt(hex[1] + hex[1], 16);
    const b = parseInt(hex[2] + hex[2], 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  if (hex.length === 6) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  return `rgba(36,112,196,${alpha})`;
}

/* ---------------- 视图：交易行 ---------------- */
async function viewTrade(root) {
  setTitle(TITLES.trade);
  root.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <div class="chips" id="cat-chips">${CATEGORIES.map((c) => `
          <button class="chip${c.value === state.category ? " active" : ""}" data-cat="${c.value}">${esc(c.label)}</button>`).join("")}
        </div>
        <div style="flex:1"></div>
        <select class="select" id="sort-select">
          <option value="">默认排序</option>
          <option value="current_price:desc">价格从高到低</option>
          <option value="current_price:asc">价格从低到高</option>
          <option value="today_change:asc">今日跌幅优先</option>
          <option value="grid_price:desc">单格价值从高到低</option>
        </select>
        <button class="btn" id="refresh-btn">刷新</button>
      </div>
      <div id="trade-body"><div class="empty">加载中…</div></div>
    </div>`;

  $$("#cat-chips .chip", root).forEach((btn) => {
    btn.addEventListener("click", () => {
      state.category = btn.dataset.cat;
      state.page = 1;
      $$("#cat-chips .chip", root).forEach((b) => b.classList.toggle("active", b === btn));
      loadTrade();
    });
  });
  $("#sort-select", root).addEventListener("change", (e) => {
    const [sort, order] = e.target.value.split(":");
    state.sort = sort || "";
    state.order = order || "desc";
    state.page = 1;
    loadTrade();
  });
  $("#refresh-btn", root).addEventListener("click", () => loadTrade(true));

  await loadTrade();
}

async function loadTrade(force = false) {
  const body = $("#trade-body");
  if (!body) return;
  body.innerHTML = `<div class="empty">${force ? "正在同步…" : "加载中…"}</div>`;
  try {
    const params = { page: state.page, page_size: state.size };
    if (state.keyword) params.keyword = state.keyword;
    if (state.category) params.category = state.category;
    if (state.sort) {
      params.sort = state.sort;
      params.order = state.order;
    }
    const res = await api("trade", params);
    const data = res.data || {};
    const items = data.items || [];
    if (!items.length) {
      body.innerHTML = `<div class="empty">没有匹配的物品</div>`;
      return;
    }
    body.innerHTML = `
      <div class="table-wrap"><table class="table">
        <thead><tr>
          <th>物品</th><th>品类</th><th class="right">等级</th>
          <th class="right">现价</th><th class="right">今日</th>
          <th class="hide-sm">7 日区间</th><th class="right">更新</th>
        </tr></thead>
        <tbody>${items.map((i) => `
          <tr>
            <td><div class="cell-item">${thumb(i.icon_url, i.name)}
              <div style="min-width:0">
                <div class="name">${esc(i.name)}</div>
                <div class="meta">${esc(i.item_type || "")}${i.width && i.length ? ` · ${esc(i.width)}×${esc(i.length)} 格` : ""}</div>
              </div></div></td>
            <td class="muted nobreak">${esc(i.category_cn || "—")}</td>
            <td class="right">${gradeTag(i.grade_raw || i.grade)}</td>
            <td class="num">${fmtMoney(i.current_price)}</td>
            <td class="right"><span class="delta ${deltaClass(i.today_change)}">${esc(fmtPct(i.today_change, i.today_change_text))}</span></td>
            <td class="hide-sm">${rangeBar(i.seven_day_range, i.current_price)}</td>
            <td class="right mono muted nobreak">${esc((i.last_update || "").slice(5))}</td>
          </tr>`).join("")}
        </tbody></table></div>
      ${pagerHtml(data)}`;
    bindPager(body, (page) => { state.page = page; loadTrade(); });
  } catch (err) {
    body.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

function pagerHtml(data) {
  const total = Number(data.total || 0);
  const size = Number(data.page_size || state.size);
  const page = Number(data.page || state.page);
  const pages = Math.max(1, Math.ceil(total / size));
  return `<div class="pager">
    <span>共 ${fmtInt(total)} 条 · 第 ${page}/${pages} 页</span>
    <span class="spacer"></span>
    <button class="btn" data-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>上一页</button>
    <button class="btn" data-page="${page + 1}" ${page >= pages ? "disabled" : ""}>下一页</button>
  </div>`;
}

function bindPager(root, onGo) {
  $$("[data-page]", root).forEach((btn) => {
    btn.addEventListener("click", () => {
      const page = Number(btn.dataset.page);
      if (page > 0) onGo(page);
    });
  });
}

/* ---------------- 视图：弹药行情 ---------------- */
async function viewAmmo(root) {
  setTitle(TITLES.ammo);
  root.innerHTML = `
    <div class="idx-grid" id="idx-grid"></div>
    <div class="card" style="margin-top:12px">
      <div class="toolbar">
        <div class="chips" id="grade-chips">
          ${[["", "全部等级"], ["5", "5 级"], ["4", "4 级"], ["3", "3 级"], ["2", "2 级"], ["1", "1 级"]]
            .map(([v, l]) => `<button class="chip${v === state.ammoGrade ? " active" : ""}" data-grade="${v}">${l}</button>`).join("")}
        </div>
        <div style="flex:1"></div>
        <button class="btn" id="refresh-btn">刷新</button>
      </div>
      <div id="ammo-body"><div class="empty">加载中…</div></div>
    </div>`;

  $$("#grade-chips .chip", root).forEach((btn) => {
    btn.addEventListener("click", () => {
      state.ammoGrade = btn.dataset.grade;
      $$("#grade-chips .chip", root).forEach((b) => b.classList.toggle("active", b === btn));
      state.page = 1;
      loadAmmo();
    });
  });
  $("#refresh-btn", root).addEventListener("click", () => loadAmmo(true));
  await loadAmmo();
}

async function loadAmmo(force = false) {
  const body = $("#ammo-body");
  if (!body) return;
  body.innerHTML = `<div class="empty">${force ? "正在同步…" : "加载中…"}</div>`;
  try {
    const params = { page: state.page, page_size: state.size };
    if (state.keyword) params.keyword = state.keyword;
    if (state.ammoGrade) params.grade = state.ammoGrade;
    const res = await api("ammo", params);
    const data = res.data || {};
    const items = data.items || [];
    renderIndices($("#idx-grid"), data.indices || []);
    if (!items.length) {
      body.innerHTML = `<div class="empty">没有匹配的弹药</div>`;
      return;
    }
    body.innerHTML = `
      <div class="table-wrap"><table class="table">
        <thead><tr>
          <th>弹药</th><th>口径</th><th class="right">穿透</th>
          <th class="right">单价</th><th class="right">今日</th>
          <th class="right hide-sm">30 发整包</th><th class="right">更新</th>
        </tr></thead>
        <tbody>${items.map((i) => {
          const pack = (i.pack_prices || []).find((p) => Number(p.pack_size) === 30) || (i.pack_prices || [])[0];
          return `<tr>
            <td><div class="cell-item">${thumb(i.icon_url, i.name)}
              <div style="min-width:0"><div class="name">${esc(i.name)}</div>
                <div class="meta">${esc(i.grade_label || "")}${i.model && i.model !== i.name ? ` · ${esc(i.model)}` : ""}</div>
              </div></div></td>
            <td class="muted nobreak">${esc(i.caliber || "—")}</td>
            <td class="right"><span class="tag">${esc(i.penetration || "—")}</span></td>
            <td class="num">${fmtMoney(i.unit_current_price)}</td>
            <td class="right"><span class="delta ${deltaClass(i.today_change)}">${esc(fmtPct(i.today_change, i.today_change_text))}</span></td>
            <td class="num muted hide-sm">${pack ? fmtMoney(pack.pack_price) : "—"}</td>
            <td class="right mono muted nobreak">${esc(String(i.last_update || "").slice(5, 16))}</td>
          </tr>`;
        }).join("")}
        </tbody></table></div>
      ${pagerHtml(data)}`;
    bindPager(body, (page) => { state.page = page; loadAmmo(); });
  } catch (err) {
    body.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

/* ---------------- 视图：战备值 ---------------- */
const PREP_CATS = [
  { value: "", label: "全部" },
  { value: "protect", label: "护甲" },
  { value: "helmet", label: "头盔" },
  { value: "backpack", label: "背包" },
  { value: "collection", label: "收集品" },
];

async function viewPreparedness(root) {
  setTitle(TITLES.preparedness);
  root.innerHTML = `
    <div class="card">
      <div class="toolbar">
        <div class="chips" id="prep-chips">${PREP_CATS.map((c) => `
          <button class="chip${c.value === state.prepCategory ? " active" : ""}" data-cat="${c.value}">${esc(c.label)}</button>`).join("")}
        </div>
        <div style="flex:1"></div>
        <select class="select" id="prep-sort">
          <option value="">默认顺序</option>
          <option value="diff:desc">本页差额从高到低</option>
          <option value="diff:asc">本页差额从低到高</option>
          <option value="price:desc">本页市场价从高到低</option>
        </select>
        <button class="btn" id="refresh-btn">刷新</button>
      </div>
      <div id="prep-body"><div class="empty">加载中…</div></div>
    </div>`;

  $$("#prep-chips .chip", root).forEach((btn) => {
    btn.addEventListener("click", () => {
      state.prepCategory = btn.dataset.cat;
      state.page = 1;
      $$("#prep-chips .chip", root).forEach((b) => b.classList.toggle("active", b === btn));
      loadPreparedness();
    });
  });
  $("#prep-sort", root).addEventListener("change", (e) => {
    const [field, order] = e.target.value.split(":");
    state.pageSort = field || "";
    state.pageOrder = order || "desc";
    loadPreparedness();
  });
  $("#refresh-btn", root).addEventListener("click", () => loadPreparedness(true));
  await loadPreparedness();
}

async function loadPreparedness(force = false) {
  const body = $("#prep-body");
  if (!body) return;
  body.innerHTML = `<div class="empty">${force ? "正在同步…" : "加载中…"}</div>`;
  try {
    const params = { page: state.page, page_size: state.size };
    if (state.keyword) params.keyword = state.keyword;
    if (state.prepCategory) params.category = state.prepCategory;
    const res = await api("preparedness", params);
    const data = res.data || {};
    let items = (data.items || []).filter((i) => i.preparedness_diff !== null && i.preparedness_diff !== undefined);

    if (state.pageSort === "diff") {
      items = items.slice().sort((a, b) => state.pageOrder === "desc"
        ? Number(b.preparedness_diff) - Number(a.preparedness_diff)
        : Number(a.preparedness_diff) - Number(b.preparedness_diff));
    } else if (state.pageSort === "price") {
      items = items.slice().sort((a, b) => Number(b.latest_price) - Number(a.latest_price));
    }

    if (!items.length) {
      body.innerHTML = `<div class="empty">没有匹配的物品</div>`;
      return;
    }
    const maxDiff = Math.max(...items.map((i) => Math.abs(Number(i.preparedness_diff) || 0)), 1);
    body.innerHTML = `
      <div class="table-wrap"><table class="table">
        <thead><tr>
          <th>物品</th><th>类别</th><th class="right">等级</th>
          <th class="right">市场价</th><th class="right">系统价</th>
          <th class="right">战备差额</th><th class="hide-sm">差额幅度</th>
        </tr></thead>
        <tbody>${items.map((i) => {
          const diff = Number(i.preparedness_diff);
          const pct = Math.min(100, (Math.abs(diff) / maxDiff) * 100);
          return `<tr>
            <td><div class="cell-item">${thumb(i.icon_url, i.name)}
              <div style="min-width:0"><div class="name">${esc(i.name)}</div>
                <div class="meta">${esc(i.last_update || "")}</div></div></div></td>
            <td class="muted nobreak">${esc(i.category_cn || "—")}</td>
            <td class="right">${gradeTag(i.grade)}</td>
            <td class="num">${fmtMoney(i.latest_price)}</td>
            <td class="num muted">${fmtMoney(i.system_price)}</td>
            <td class="num"><span class="delta ${deltaClass(diff)}">${diff > 0 ? "+" : ""}${fmtMoney(diff)}</span></td>
            <td class="hide-sm"><span class="diff-bar"><i style="width:${pct.toFixed(1)}%;${diff < 0 ? "background:var(--up)" : ""}"></i></span></td>
          </tr>`;
        }).join("")}
        </tbody></table></div>
      ${pagerHtml(data)}`;
    bindPager(body, (page) => { state.page = page; loadPreparedness(); });
  } catch (err) {
    body.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

/* ---------------- 视图：关于 ---------------- */
function viewAbout(root) {
  setTitle(TITLES.about);
  root.innerHTML = `
    <div class="card prose">
      <h2>这是什么</h2>
      <p>一个可以直接跑起来的三角洲行动数据展示平台示例：交易行实时价格、弹药行情指数、物品战备值差额，
        数据来自 <a href="https://api.yunmaku.com" target="_blank" rel="noopener" style="color:var(--primary)">云码库 API</a>。
        本项目以 MIT 协议开源，可自由改造为自己的数据站。</p>

      <h3>用到的接口</h3>
      <div class="table-wrap" style="margin-top:8px">
        <table class="table">
          <thead><tr><th>路径</th><th>说明</th><th class="right">点数</th></tr></thead>
          <tbody>
            <tr><td class="mono">/v1/trade</td><td class="muted">交易行全部在售物品的实时价格（分页、关键词、分类、排序）</td><td class="num">1</td></tr>
            <tr><td class="mono">/v1/ammo</td><td class="muted">各类弹药实时价格与四档弹药指数走势</td><td class="num">1</td></tr>
            <tr><td class="mono">/v1/trade/preparedness</td><td class="muted">物品战备值差额（市场价 / 系统价 / 差额）</td><td class="num">2</td></tr>
          </tbody>
        </table>
      </div>

      <h3>本地运行</h3>
      <pre><code># 1. 放好密钥（二选一）
cp config.example.json config.json   # 然后填入 api_key
export YUNMAKU_API_KEY=你的密钥       # 或者用环境变量

# 2. 启动（零第三方依赖，Python 3.9+）
python app.py

# 3. 打开 http://127.0.0.1:8000</code></pre>
      <p style="margin-top:8px">没有密钥也能跑：<code>python app.py --mock</code> 会用仓库内置的样例数据离线演示界面。</p>

      <h3>接入自己的站点</h3>
      <ul>
        <li>密钥只在 <code>app.py</code> 里使用，浏览器永远拿不到；页面通过同源 <code>/api/*</code> 取数，因此不需要开跨域。</li>
        <li>默认对同一查询缓存 60 秒（<code>cache_ttl</code>），翻页、切分类都不会重复扣点。</li>
        <li>接口路径写死在 <code>ROUTES</code>，代理不会变成任意请求转发器。</li>
        <li>上线时建议用 <code>--host 0.0.0.0</code> 配合 Nginx 反代，并把 <code>config.json</code> 排除在版本库外（已在 <code>.gitignore</code>）。</li>
      </ul>

      <h3>点数与错误提示</h3>
      <p>每次请求成功会按接口计费，页面右上角实时显示本次消耗与余额。余额不足返回 402、密钥无效返回 401、
        接口未在计费规则里登记返回 403，页面会直接给出对应说明。</p>

      <h3>免责声明</h3>
      <p>本项目为第三方开发者工具，与《三角洲行动》官方无任何关联；游戏名称、图标与素材版权归原权利人所有。
        数据仅供参考，交易决策请自行判断。</p>
    </div>`;
}

/* ---------------- 路由 ---------------- */
const VIEWS = {
  market: viewMarket,
  trade: viewTrade,
  ammo: viewAmmo,
  preparedness: viewPreparedness,
  about: viewAbout,
};

async function route() {
  const raw = (location.hash || "#/market").replace(/^#\/?/, "");
  const view = VIEWS[raw] ? raw : "market";
  state.view = view;
  state.page = 1;
  $$("#nav .nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  const root = $("#view");
  root.innerHTML = `<div class="empty">加载中…</div>`;
  $("#search-box").style.display = view === "trade" || view === "preparedness" ? "" : "none";
  try {
    await VIEWS[view](root);
    paintCost();
  } catch (err) {
    showError(root, err.message);
  }
}

function bindShell() {
  $("#menu-btn").addEventListener("click", () => document.body.classList.toggle("nav-open"));
  $("#scrim").addEventListener("click", () => document.body.classList.remove("nav-open"));

  $("#theme-btn").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("tdp-theme", next);
    route();
  });

  $("#search-input").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const value = e.target.value.trim();
    state.keyword = value;
    state.page = 1;
    if (state.view !== "trade" && state.view !== "preparedness") {
      location.hash = "#/trade";
      return;
    }
    state.view === "trade" ? loadTrade() : loadPreparedness();
  });

  window.addEventListener("hashchange", route);
}

function boot() {
  const saved = localStorage.getItem("tdp-theme");
  if (saved) document.documentElement.dataset.theme = saved;
  else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    document.documentElement.dataset.theme = "dark";
  }
  renderNav();
  bindShell();
  route();
}

boot();
