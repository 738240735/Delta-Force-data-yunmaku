/* 三角洲数据展示平台 · 前端
   所有数据经同源 /api/* 代理取得，浏览器不接触 API 密钥。 */

const NAV = [
  {
    group: "",
    items: [
      { id: "market", title: "交易大盘", ico: "M3 13h4v8H3zM10 7h4v14h-4zM17 3h4v18h-4z" },
      { id: "trade", title: "交易行", ico: "M4 6h16M4 12h16M4 18h10" },
      { id: "ammo", title: "弹药行情", ico: "M7 4h10v4H7zM6 8h12l-2 12H8z" },
      { id: "preparedness", title: "战备值", ico: "M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" },
      { id: "crafting", title: "特勤处制造", ico: "M14 3l7 7-4 4-7-7zM3 14l7 7M4 21l4-4M14 4l-3 3" },
      { id: "record", title: "战绩查询", ico: "M7 4h10v5a5 5 0 0 1-10 0zM12 14v4M9 20h6M17 6h2v2a3 3 0 0 1-3 3M7 6H5v2a3 3 0 0 0 3 3" },
    ],
  },
];

const TITLES = {
  market: "交易大盘",
  trade: "交易行",
  ammo: "弹药行情",
  preparedness: "战备值",
  crafting: "特勤处制造",
  record: "战绩查询",
};

/* 站点信息由后台填写，前台启动时从 /api/site 拉一份覆盖这里 */
const SITE = {
  name: "三角洲数据",
  subtitle: "",
  logo: "",
  title: "三角洲数据展示平台",
  description: "",
  footer_text: "",
  footer_url: "",
  footer_url_text: "",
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
  craftPlace: "",
  craftLevel: "",
  craftSort: "estimated_profit",
  craftOrder: "desc",
  loading: false,
  stale: "",
  errEpoch: false,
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

function loadingHtml(text) {
  return `<div class="loading"><i></i><i></i><i></i><span>${esc(text)}</span></div>`;
}

function skeletonRows(n) {
  const rows = Array.from({ length: n || 8 }).map(() => `
    <div class="sk-row">
      <span class="skeleton sk-thumb"></span>
      <span class="skeleton" style="width:24%"></span>
      <span class="skeleton" style="width:12%"></span>
      <span class="skeleton" style="width:9%;margin-left:auto"></span>
    </div>`).join("");
  return `<div class="sk-table">${rows}</div>`;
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
/* 对外文案：只说明「取不到数据」，不暴露任何配置项、上游名称或后台操作路径 */
const MESSAGES = {
  401: "数据服务暂时不可用，请稍后再试",
  402: "数据服务暂时不可用，请稍后再试",
  403: "该数据暂未开放，请稍后再试",
  404: "没有找到对应内容",
  429: "请求过于频繁，请稍后再试",
  500: "数据服务暂时不可用，请稍后再试",
  502: "数据服务暂时不可用，请稍后再试",
  503: "数据服务暂时不可用，请稍后再试",
};
const GENERIC_ERROR = "数据服务暂时不可用，请稍后再试";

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
    throw new Error(GENERIC_ERROR);
  }
  let payload = null;
  try {
    payload = await resp.json();
  } catch (e) {
    const err = new Error(MESSAGES[resp.status] || GENERIC_ERROR);
    err.status = resp.status;
    throw err;
  }
  if (!resp.ok || (payload && payload.code && payload.code >= 400)) {
    state.stale = "";
    state.errEpoch = true;
    paintStale();
    const status = payload && payload.code ? payload.code : resp.status;
    /* 上游给的原始 message 一律不往页面透传，只走本地白名单文案 */
    const err = new Error(MESSAGES[status] || GENERIC_ERROR);
    err.status = status;
    throw err;
  }
  const staleAt = resp.headers.get("X-Stale") === "1" ? (payload.snapshot_at || "") : "";
  /* 同一轮渲染里已经出现过失败时，改用整页错误提示，不再挂「最近数据」提示条 */
  state.stale = state.errEpoch ? "" : staleAt;
  paintStale();
  return { data: payload.data || {}, meta: payload, cached: resp.headers.get("X-Cache") === "hit",
    mock: resp.headers.get("X-Mock") === "1", stale: staleAt };
}

/* 接口不可用、后端用最近一次成功数据兜底时，在内容上方固定提示，避免被当成实时价 */
function paintStale() {
  const bar = $("#stale-bar");
  if (!bar) return;
  if (!state.stale) {
    bar.hidden = true;
    bar.textContent = "";
    return;
  }
  bar.hidden = false;
  bar.textContent = `数据服务暂时不可用，当前展示最近一次成功取到的数据（${state.stale}）`;
}

function paintCost() {}

/* ---------------- 渲染：外壳 ---------------- */
function renderNav() {
  const nav = $("#nav");
  nav.innerHTML = NAV.map((group) => `
    ${group.group ? `<div class="nav-group">${esc(group.group)}</div>` : ""}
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
  document.title = `${text} · ${SITE.title || SITE.name}`;
}

/* ---------------- 站点信息与公告 ---------------- */
let MARK_FALLBACK = "";

function applyLogo(url) {
  const mark = $("#brand-mark");
  if (mark) {
    const img = mark.querySelector("img");
    if (url) {
      mark.classList.add("has-img");
      if (img) img.src = url;
      else mark.innerHTML = `<img src="${esc(url)}" alt="${esc(SITE.name || "")}">`;
    } else if (img) {
      mark.classList.remove("has-img");
      mark.innerHTML = MARK_FALLBACK;
    }
  }
  const icon = document.querySelector('link[rel="icon"]');
  if (icon && url) {
    icon.setAttribute("href", url);
    icon.removeAttribute("type");
  }
}

function applySite() {
  const nameEl = $("#brand-name");
  if (nameEl) nameEl.textContent = SITE.name || "三角洲数据";
  applyLogo(SITE.logo || "");
  const subEl = $("#brand-sub");
  if (subEl) {
    subEl.textContent = SITE.subtitle || "";
    subEl.hidden = !SITE.subtitle;
  }

  const footText = $("#foot-text");
  if (footText) footText.textContent = SITE.footer_text || "";

  const footLink = $("#foot-link");
  if (footLink) {
    footLink.textContent = SITE.footer_url_text || SITE.footer_url || "";
    if (SITE.footer_url) {
      footLink.href = SITE.footer_url;
      footLink.hidden = false;
    } else {
      footLink.removeAttribute("href");
      footLink.hidden = true;
    }
  }

  const footWrap = document.querySelector(".side-foot");
  if (footWrap) footWrap.hidden = !(SITE.footer_text || SITE.footer_url);

  const desc = document.querySelector('meta[name="description"]');
  if (desc && SITE.description) desc.setAttribute("content", SITE.description);

  const page = $("#page-title");
  const current = page ? page.textContent : "";
  document.title = current ? `${current} · ${SITE.title || SITE.name}` : (SITE.title || SITE.name);
}

const ANN_CLOSED_KEY = "tdp-ann-closed";

function closedAnns() {
  try {
    const raw = JSON.parse(localStorage.getItem(ANN_CLOSED_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

const ANN_ICONS = {
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h2v5h-2"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  success: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
};

function renderAnnouncements(list) {
  const bar = $("#ann-bar");
  if (!bar) return;
  const closed = closedAnns();
  const items = (list || []).filter((a) => a && !closed.includes(a.id) && (a.title || a.body));
  if (!items.length) {
    bar.hidden = true;
    bar.innerHTML = "";
    return;
  }
  bar.innerHTML = items.slice(0, 3).map((a) => {
    const level = ANN_ICONS[a.level] ? a.level : "info";
    return `<div class="ann-item" data-level="${level}" data-id="${esc(a.id)}">
      <svg class="ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ANN_ICONS[level]}</svg>
      <div class="txt">${a.title ? `<b>${esc(a.title)}</b>` : ""}${a.body ? `<p>${esc(a.body)}</p>` : ""}</div>
      <button class="x" type="button" aria-label="关闭公告">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>`;
  }).join("");
  bar.hidden = false;

  $$(".ann-item .x", bar).forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = btn.closest(".ann-item");
      if (item) {
        const id = item.dataset.id;
        const next = closedAnns();
        if (id && !next.includes(id)) next.push(id);
        localStorage.setItem(ANN_CLOSED_KEY, JSON.stringify(next.slice(-30)));
        item.remove();
      }
      if (!bar.querySelector(".ann-item")) bar.hidden = true;
    });
  });
}

async function loadSite() {
  try {
    const res = await fetch("/api/site", { credentials: "same-origin" });
    if (!res.ok) return;
    const json = await res.json();
    const data = (json && json.data) || {};
    Object.assign(SITE, data.site || {});
    applySite();
    renderAnnouncements(data.announcements || []);
  } catch {
    /* 站点信息拿不到就继续用默认文案，不影响行情展示 */
  }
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
      ${skeletonRows(6)}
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
  const h = canvas.clientHeight || 54;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  const pts = values.filter((v) => Number.isFinite(v));
  if (pts.length < 2) return;

  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const padX = 2;
  const padY = 6;
  const xAt = (i) => padX + (i / (pts.length - 1)) * (w - padX * 2);
  const yAt = (v) => padY + (1 - (v - min) / span) * (h - padY * 2);
  const coords = pts.map((v, i) => [xAt(i), yAt(v)]);
  const stroke = up ? getVar("--up") : getVar("--down");

  // 首值基准线：一眼看出区间内是涨还是跌
  ctx.save();
  ctx.setLineDash([3, 4]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = hexToRgba(stroke, 0.24);
  ctx.beginPath();
  ctx.moveTo(padX, coords[0][1]);
  ctx.lineTo(w - padX, coords[0][1]);
  ctx.stroke();
  ctx.restore();

  // 平滑折线：相邻点用中点做三次贝塞尔，避免锯齿
  const line = new Path2D();
  line.moveTo(coords[0][0], coords[0][1]);
  for (let i = 1; i < coords.length; i++) {
    const [px, py] = coords[i - 1];
    const [cx, cy] = coords[i];
    const mx = (px + cx) / 2;
    line.bezierCurveTo(mx, py, mx, cy, cx, cy);
  }

  // 面积渐变
  const area = new Path2D(line);
  area.lineTo(coords[coords.length - 1][0], h);
  area.lineTo(coords[0][0], h);
  area.closePath();
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, hexToRgba(stroke, 0.24));
  grad.addColorStop(0.7, hexToRgba(stroke, 0.05));
  grad.addColorStop(1, hexToRgba(stroke, 0));
  ctx.fillStyle = grad;
  ctx.fill(area);

  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.8;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke(line);

  // 末端标记
  const [lx, ly] = coords[coords.length - 1];
  ctx.beginPath();
  ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
  ctx.fillStyle = stroke;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(lx, ly, 1.3, 0, Math.PI * 2);
  ctx.fillStyle = getVar("--card");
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
        <div class="tb-side">
          <select class="select" id="sort-select">
            <option value="">默认排序</option>
            <option value="current_price:desc">价格从高到低</option>
            <option value="current_price:asc">价格从低到高</option>
            <option value="today_change:asc">今日跌幅优先</option>
            <option value="grid_price:desc">单格价值从高到低</option>
          </select>
          <button class="btn" id="refresh-btn">刷新</button>
        </div>
      </div>
      <div id="trade-body">${skeletonRows(8)}</div>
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
  body.innerHTML = loadingHtml(force ? "正在同步…" : "加载中…");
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
        <div class="tb-side">
          <button class="btn" id="refresh-btn">刷新</button>
        </div>
      </div>
      <div id="ammo-body">${skeletonRows(6)}</div>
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
  body.innerHTML = loadingHtml(force ? "正在同步…" : "加载中…");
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
        <div class="tb-side">
          <select class="select" id="prep-sort">
            <option value="">默认顺序</option>
            <option value="diff:desc">本页差额从高到低</option>
            <option value="diff:asc">本页差额从低到高</option>
            <option value="price:desc">本页市场价从高到低</option>
          </select>
          <button class="btn" id="refresh-btn">刷新</button>
        </div>
      </div>
      <div id="prep-body">${skeletonRows(8)}</div>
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
  body.innerHTML = loadingHtml(force ? "正在同步…" : "加载中…");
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

/* ---------------- 视图：特勤处制造 ---------------- */
const CRAFT_PLACES = [
  { value: "", label: "全部制造台" },
  { value: "workbench", label: "工作台" },
  { value: "armory", label: "军械台" },
  { value: "pharmacy", label: "制药台" },
  { value: "tech", label: "电子台" },
];

const CRAFT_SORTS = [
  { value: "estimated_profit:desc", label: "预估利润从高到低" },
  { value: "profit_per_hour:desc", label: "时均利润从高到低" },
  { value: "today_max_profit:desc", label: "今日最高利润" },
  { value: "seven_day_max_profit:desc", label: "7 日最高利润" },
  { value: "estimated_revenue:desc", label: "产出价值从高到低" },
  { value: "period_hours:asc", label: "制造时长从短到长" },
];

let craftLevels = [];

async function viewCrafting(root) {
  setTitle(TITLES.crafting);
  root.innerHTML = `
    <div class="kpis" id="craft-kpis">
      ${[1, 2, 3, 4].map(() => `<div class="card kpi"><div class="skeleton" style="width:52%"></div>
        <div class="skeleton" style="width:72%;height:22px;margin-top:10px"></div></div>`).join("")}
    </div>
    <div class="card" style="margin-top:12px">
      <div class="toolbar">
        <div class="chips" id="place-chips">${CRAFT_PLACES.map((c) => `
          <button class="chip${c.value === state.craftPlace ? " active" : ""}" data-place="${c.value}">${esc(c.label)}</button>`).join("")}
        </div>
        <div class="tb-side">
          <select class="select" id="level-select">
            ${[["", "全部等级"], ["1", "1 级台"], ["2", "2 级台"], ["3", "3 级台"]]
              .map(([v, l]) => `<option value="${v}"${v === state.craftLevel ? " selected" : ""}>${l}</option>`).join("")}
          </select>
          <select class="select" id="craft-sort">
            ${CRAFT_SORTS.map((s) => `<option value="${s.value}"${s.value === `${state.craftSort}:${state.craftOrder}` ? " selected" : ""}>${esc(s.label)}</option>`).join("")}
          </select>
          <button class="btn" id="refresh-btn">刷新</button>
        </div>
      </div>
      <div id="craft-body">${skeletonRows(8)}</div>
    </div>`;

  $$("#place-chips .chip", root).forEach((btn) => {
    btn.addEventListener("click", () => {
      state.craftPlace = btn.dataset.place;
      state.page = 1;
      $$("#place-chips .chip", root).forEach((b) => b.classList.toggle("active", b === btn));
      loadCrafting();
    });
  });
  $("#level-select", root).addEventListener("change", (e) => {
    state.craftLevel = e.target.value;
    state.page = 1;
    loadCrafting();
  });
  $("#craft-sort", root).addEventListener("change", (e) => {
    const [sort, order] = e.target.value.split(":");
    state.craftSort = sort;
    state.craftOrder = order;
    state.page = 1;
    loadCrafting();
  });
  $("#refresh-btn", root).addEventListener("click", () => loadCrafting(true));

  await loadCrafting();
}

async function loadCrafting(force = false) {
  const body = $("#craft-body");
  if (!body) return;
  body.innerHTML = loadingHtml(force ? "正在同步…" : "加载中…");
  try {
    const params = { page: state.page, page_size: state.size,
      sort: state.craftSort, order: state.craftOrder, has_missing_price: "false" };
    if (state.keyword) params.keyword = state.keyword;
    if (state.craftPlace) params.place = state.craftPlace;
    if (state.craftLevel) params.required_level = state.craftLevel;
    const res = await api("crafting", params);
    const data = res.data || {};
    craftLevels = data.place_levels || [];
    const rows = data.recipes || [];

    const stats = data.profit_stats || {};
    const best = rows.reduce((acc, r) => (Number(r.estimated_profit) > Number(acc) ? r.estimated_profit : acc), 0);
    $("#craft-kpis").innerHTML = `
      <div class="card kpi">
        <div class="label">配方数量</div>
        <div class="value">${fmtInt(data.total)}<small>条</small></div>
        <div class="foot">${data.recipes_with_missing_price ? `另有 ${fmtInt(data.recipes_with_missing_price)} 条缺价未列出` : "价格数据完整"}</div>
      </div>
      <div class="card kpi">
        <div class="label">可盈利配方</div>
        <div class="value">${fmtInt(stats.positive_count)}<small>条</small></div>
        <div class="foot">共 ${fmtInt(stats.count)} 条有价格数据</div>
      </div>
      <div class="card kpi">
        <div class="label">单次最高利润</div>
        <div class="value">${fmtMoney(stats.max ?? best)}</div>
        <div class="foot">按当前交易行价估算</div>
      </div>
      <div class="card kpi">
        <div class="label">数据时间</div>
        <div class="value" style="font-size:17px">${esc(data.generated_at || "—")}</div>
        <div class="foot">${res.cached ? "命中本地缓存" : "刚刚同步"}</div>
      </div>`;

    if (!rows.length) {
      body.innerHTML = `<div class="empty">没有匹配的配方</div>`;
      return;
    }

    body.innerHTML = `
      <div class="table-wrap"><table class="table">
        <thead><tr>
          <th>产出物</th><th>制造台</th><th class="right">时长</th>
          <th class="right">材料成本</th><th class="right hide-sm">产出价值</th>
          <th class="right">预估利润</th><th class="right hide-sm">时均利润</th>
        </tr></thead>
        <tbody>${rows.map((r, i) => craftRow(r, i)).join("")}</tbody>
      </table></div>
      ${pagerHtml(data)}`;
    bindPager(body, (page) => { state.page = page; loadCrafting(); });

    $$("tr[data-idx]", body).forEach((tr) => {
      tr.addEventListener("click", () => {
        const row = $(`tr[data-detail="${tr.dataset.idx}"]`, body);
        if (!row) return;
        row.hidden = !row.hidden;
        tr.classList.toggle("open", !row.hidden);
      });
    });
  } catch (err) {
    body.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

function craftRow(r, i) {
  const out = r.output || {};
  const profit = r.estimated_profit;
  const perHour = r.profit_per_hour;
  const places = r.place_cn || r.place || "—";
  return `<tr class="row-toggle" data-idx="${i}">
    <td><div class="cell-item">${thumb(out.icon_url, out.name)}
      <div style="min-width:0"><div class="name">${esc(out.name || "—")}
        ${r.has_missing_price ? `<span class="tag warn">缺价</span>` : ""}</div>
        <div class="meta">${esc(r.materials_count || 0)} 种材料${r.per_count > 1 ? ` · 单次 ${esc(r.per_count)} 个` : ""}</div>
      </div></div></td>
    <td class="muted nobreak">${esc(places)}<span class="muted"> · ${esc(r.required_level ?? "?")} 级</span></td>
    <td class="right nobreak">${esc(r.duration_text || "—")}</td>
    <td class="num">${fmtMoney(r.estimated_material_cost)}</td>
    <td class="num hide-sm">${fmtMoney(r.estimated_revenue)}</td>
    <td class="right"><span class="delta ${deltaClass(profit)}">${profit > 0 ? "+" : ""}${fmtMoney(profit)}</span></td>
    <td class="num hide-sm">${perHour === null || perHour === undefined ? "—" : fmtMoney(perHour)}</td>
  </tr>
  <tr class="detail-row" data-detail="${i}" hidden><td colspan="7">${craftDetail(r)}</td></tr>`;
}

function craftDetail(r) {
  const mats = (r.materials || []).map((m) => `
    <span class="mat">
      ${thumb(m.icon_url, m.name)}
      <span class="mat-name">${esc(m.name)}</span>
      <span class="mat-num">×${esc(m.required_count)}</span>
      <span class="mat-price">${fmtMoney(m.unit_price)}</span>
    </span>`).join("");
  const durations = Object.entries(r.durations_by_level || {})
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([lv, info]) => `${lv} 级 ${esc(info.duration_text)}`).join(" · ");
  const unlock = craftLevels.find((l) => l.place === r.place && Number(l.level) === Number(r.required_level));
  const unlockMats = (unlock && unlock.requirements || []).map((m) => `
    <span class="mat"><span class="mat-name">${esc(m.name)}</span>
      <span class="mat-num">×${esc(m.required_count)}</span></span>`).join("");

  return `<div class="craft-detail">
    <div class="craft-line"><span class="craft-label">材料</span><span class="mats">${mats || `<span class="muted">该配方未收录材料明细</span>`}</span></div>
    <div class="craft-line"><span class="craft-label">时长</span>
      <span class="muted">${durations || esc(r.period || r.duration_text || "—")}</span></div>
    ${unlock ? `<div class="craft-line"><span class="craft-label">解锁</span>
      <span class="muted">${esc(unlock.condition || "")}${unlockMats ? `　需要 ${unlockMats}` : ""}</span></div>` : ""}
    <div class="craft-line"><span class="craft-label">其他</span>
      <span class="muted">手续费 ${Math.round(Number(r.fee_rate || 0) * 100)}% · 今日最高 ${fmtMoney(r.today_max_profit)} · 7 日最高 ${fmtMoney(r.seven_day_max_profit)}</span></div>
  </div>`;
}

/* ---------------- 视图：战绩查询 ---------------- */
const RC_KEY = "tdp-record-auth";
/* 上游只给了这两个地图编号的固定映射，其余按编号直显，不做猜测 */
const RC_MAPS = {
  2231: "零号大坝·前夜", 2232: "零号大坝·永夜", 2201: "零号大坝·常规", 2202: "零号大坝·机密",
  2212: "零号大坝·机密单排",
  1901: "长弓溪谷·常规", 1902: "长弓溪谷·机密", 1912: "长弓溪谷·机密单排",
  3901: "航天基地·机密", 3902: "航天基地·绝密",
  8102: "巴克什·机密", 8103: "巴克什·绝密", 8803: "潮汐监狱·绝密",
  34: "烬区·占领", 33: "烬区·攻防", 54: "攀升·攻防", 75: "临界点·攻防",
  103: "攀升·占领", 107: "沟壕战·攻防", 108: "沟壕战·占领",
  111: "断轨·攻防", 112: "断轨·占领", 113: "贯穿·攻防", 114: "贯穿·占领",
  117: "攀升·钢铁洪流", 121: "刀锋·攻防", 122: "刀锋·占领", 210: "临界点·占领",
  227: "沟壕战·钢铁洪流", 302: "风暴眼·攻防", 303: "风暴眼·占领",
  516: "沟壕战·霰弹风暴", 517: "攀升·霰弹风暴", 526: "断轨·钢铁洪流",
};

const RC_OPERATORS = {
  30009: "乌鲁鲁", 10010: "威龙", 10011: "无名", 30010: "深蓝",
  30008: "牧羊人", 10012: "疾风", 10007: "红狼",
  20004: "蛊", 20003: "蜂医", 40005: "露娜", 40010: "骇爪",
};

let rcToken = "";
let rcExpire = 0;
let rcMsg = "";
let rcPlatform = "qq";
let rcPoll = null;
let rcTick = null;

function rcAuth() {
  try {
    return JSON.parse(localStorage.getItem(RC_KEY) || "null");
  } catch (e) {
    return null;
  }
}

function rcSaveAuth(value) {
  try {
    if (value) localStorage.setItem(RC_KEY, JSON.stringify(value));
    else localStorage.removeItem(RC_KEY);
  } catch (e) { /* 隐私模式下写不进去，只影响“记住登录” */ }
}

function rcStop() {
  if (rcPoll) { clearInterval(rcPoll); rcPoll = null; }
  if (rcTick) { clearInterval(rcTick); rcTick = null; }
}

function rcPaint() {
  const el = $("#rc-status");
  if (!el) return;
  const left = rcExpire ? Math.max(0, Math.round((rcExpire - Date.now()) / 1000)) : 0;
  el.textContent = rcMsg + (left > 0 ? `（${left} 秒后过期）` : "");
}

function rcRate(value) {
  if (value == null || value === "") return "—";
  if (typeof value === "string" && value.indexOf("%") >= 0) return value;
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return (n <= 1 ? n * 100 : n).toFixed(0) + "%";
}

/* 资产量级都很大，统一收成「万 / 亿」，整数不带小数点 */
function rcMoney(value) {
  if (value == null || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) >= 1e8) return (n / 1e8).toFixed(2).replace(/\.?0+$/, "") + "亿";
  if (Math.abs(n) >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, "") + "万";
  return n.toLocaleString("zh-CN");
}

function rcTier(score) {
  const n = Number(score) || 0;
  if (n >= 5000) return "统帅";
  if (n >= 4200) return "将军";
  if (n >= 3400) return "上校";
  if (n >= 2600) return "中校";
  if (n >= 2000) return "少校";
  if (n >= 1500) return "上尉";
  if (n >= 1100) return "中尉";
  if (n >= 700) return "少尉";
  if (n >= 300) return "士官";
  return "列兵";
}

/* 后台报错多是技术口径，转成用户能照做的说法 */
function rcFriendly(message) {
  const text = String(message || "");
  if (/登录|授权|凭证|扫码|frameworkToken/i.test(text)) return "登录状态已失效，请重新授权";
  if (/未配置|暂不可用|503|502/.test(text)) return "战绩服务暂时不可用，请稍后重试";
  if (/401|403/.test(text)) return "登录状态已失效，请重新授权";
  return text || "该账号暂未返回数据";
}

function rcBattle(item, opMap) {
  const raw = item.raw_record || item;
  const mapId = item.map_id != null ? item.map_id : raw.mapId;
  const time = String(raw.dtEventTime || item.event_time || "");
  const opId = raw.armedForceId;
  const gain = Number(raw.gainedPrice || 0);
  const escaped = raw.escape != null ? Number(raw.escape) === 1 : gain > 0;
  const cols = Array.isArray(raw.collections) && raw.collections.length ? raw.collections.length : null;
  return {
    map: RC_MAPS[mapId] || (mapId != null ? `地图#${mapId}` : "—"),
    date: time.slice(5, 16),
    hero: (opId != null && opMap[opId]) || (opId ? `干员#${opId}` : "—"),
    kills: Number(raw.killCnt || 0),
    gain: gain,
    profit: Number(raw.ProfitLoss || 0),
    cols: cols,
    mins: raw.gameTime ? Math.round(Number(raw.gameTime) / 60) : 0,
    out: escaped,
  };
}

function rcPlatformName(platform) {
  return platform === "wx" ? "微信" : "QQ";
}

function rcRenderDisabled(root, reason) {
  rcStop();
  rcToken = "";
  rcExpire = 0;
  const text = reason || "本站没有启用扫码通道，暂时无法读取战绩。";
  root.innerHTML = `
    <div class="card" style="padding:22px">
      <div class="rc-auth-title">战绩查询暂未开放</div>
      <div class="rc-note" style="margin-top:10px">${esc(text)}</div>
      <div class="rc-note" style="margin-top:6px">交易行、弹药行情、战备值、特勤处制造四个板块不受影响。</div>
    </div>`;
}

function rcRenderAuth(root) {
  rcStop();
  rcToken = "";
  rcExpire = 0;
  rcMsg = "";
  const isWx = rcPlatform === "wx";
  root.innerHTML = `
    <div class="card">
      <div class="rc-auth">
        <div class="rc-auth-side">
          <div class="rc-auth-title">扫码绑定游戏账号</div>
          <div class="rc-seg" id="rc-platform">
            <button type="button" class="${isWx ? "" : "on"}" data-platform="qq">QQ 区</button>
            <button type="button" class="${isWx ? "on" : ""}" data-platform="wx">微信区</button>
          </div>
          <div class="rc-steps">
            <div class="rc-step"><b>1</b><span>选好账号类型，点「获取二维码」</span></div>
            <div class="rc-step"><b>2</b><span>用手机${rcPlatformName(rcPlatform)}扫码，并在手机上确认登录</span></div>
            <div class="rc-step"><b>3</b><span>确认后本页自动读取段位、资产与最近对局</span></div>
          </div>
          <button class="btn btn-primary" id="rc-scan">获取二维码</button>
          <div class="rc-status" id="rc-status"></div>
          <div class="rc-note">授权凭证只保存在服务端，本机只留一个会话号，随时可退出清除。</div>
        </div>
        <div class="rc-qr" id="rc-qr"><span class="rc-qr-ph">二维码显示在这里</span></div>
      </div>
    </div>`;
  $("#rc-scan").addEventListener("click", () => rcStart());
  $("#rc-platform").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-platform]");
    if (!btn) return;
    const next = btn.getAttribute("data-platform");
    if (next === rcPlatform) return;
    rcPlatform = next;
    rcRenderAuth($("#view"));
  });
}

function rcExpired(text) {
  rcStop();
  rcMsg = text || "二维码已过期";
  rcPaint();
  const box = $("#rc-qr");
  if (box) box.innerHTML = `<span class="rc-qr-ph">二维码已失效，请重新获取</span>`;
}

async function rcStart() {
  rcStop();
  const btn = $("#rc-scan");
  if (btn) btn.disabled = true;
  rcExpire = 0;
  rcMsg = "正在获取二维码…";
  rcPaint();
  try {
    const res = await api("record/qr", { platform: rcPlatform });
    const data = res.data || {};
    if (data.platform) rcPlatform = String(data.platform) === "wx" ? "wx" : "qq";
    const image = String(data.qr_image || "");
    const src = /^data:image\//i.test(image) ? image : safeUrl(image);
    if (!src) throw new Error("二维码获取失败，请重试");
    rcToken = String(data.frameworkToken || "");
    rcExpire = Number(data.expire) || Date.now() + 120000;
    const box = $("#rc-qr");
    box.innerHTML = `<img src="${esc(src)}" alt="登录二维码">`;
    rcMsg = "等待扫码";
    rcPaint();
    rcTick = setInterval(rcPaint, 1000);
    rcPoll = setInterval(rcPollOnce, 2500);
  } catch (err) {
    rcMsg = err.message || "二维码获取失败";
    rcPaint();
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function rcPollOnce() {
  if (!rcToken) return;
  if (Date.now() >= rcExpire) {
    rcExpired();
    return;
  }
  try {
    const res = await api("record/status", { token: rcToken });
    const data = res.data || {};
    const status = String(data.status || (Number(data.code) === 0 ? "done" : ""));
    if (status === "done") {
      rcStop();
      rcSaveAuth({ token: rcToken, at: Date.now(), platform: rcPlatform });
      const root = $("#view");
      root.innerHTML = `<div id="rc-body"><div class="empty">授权成功，正在读取战绩…</div></div>`;
      return rcLoad();
    }
    if (status === "scanned") {
      rcMsg = "已扫码，请在手机上确认";
      rcPaint();
    } else if (status === "expired" || status === "expire" || status === "fail" || status === "failed" || status === "error") {
      rcExpired("二维码已失效");
    }
  } catch (err) {
    if (err.status === 401 || err.status === 400) rcExpired("二维码已失效，请重新扫码");
  }
}

async function viewRecord(root) {
  setTitle(TITLES.record);
  let flag = null;
  try {
    flag = (await api("record/enabled")).data || {};
  } catch (err) {
    flag = null;
  }
  if (flag && flag.enabled === false) {
    rcRenderDisabled(root, flag.reason);
    return;
  }
  const auth = rcAuth();
  if (!auth || !auth.token) {
    rcRenderAuth(root);
    return;
  }
  root.innerHTML = `<div id="rc-body"><div class="empty">正在读取战绩…</div></div>`;
  return rcLoad();
}

async function rcLoad() {
  const body = $("#rc-body");
  if (!body) return;
  const auth = rcAuth();
  if (!auth || !auth.token) {
    rcRenderAuth($("#view"));
    return;
  }
  const token = auth.token;
  body.innerHTML = `<div class="empty">正在读取战绩…</div>`;

  let role = null;
  let report = null;
  let record = null;
  let operators = null;
  let failure = "";
  let expired = false;
  const soft = (promise, label) => promise.catch((err) => {
    if (err.status === 401) expired = true;
    if (!failure) failure = err.message || `${label}读取失败`;
    return null;
  });
  [role, report, record, operators] = await Promise.all([
    soft(api("record/role", { token }), "角色信息"),
    soft(api("record/report", { token, queue: "sol" }), "战绩汇总"),
    soft(api("record/record", { token, queue: "sol", size: 20 }), "对局列表"),
    soft(api("record/operators"), "干员对照"),
  ]);

  if (!role && !report) {
    /* 会话作废（服务重启、超过两小时）：清掉本地会话号，直接回到扫码卡片 */
    if (expired) {
      rcSaveAuth(null);
      rcRenderAuth($("#view"));
      const status = $("#rc-status");
      if (status) status.textContent = "登录状态已失效，请重新扫码";
      return;
    }
    body.innerHTML = `
      <div class="card">
        <div class="empty">没有读到战绩：${esc(rcFriendly(failure))}</div>
        <div class="rc-foot"><button class="btn" id="rc-again">重新授权</button></div>
      </div>`;
    $("#rc-again").addEventListener("click", () => {
      rcSaveAuth(null);
      rcRenderAuth($("#view"));
    });
    return;
  }

  const rd = role ? (role.data.data || role.data) : {};
  const rp = rd.payload || rd;
  const rpd = report ? (report.data.data || report.data) : {};
  const payload = rpd.payload || rpd;
  const stats = payload.stats || rpd.stats || rpd || {};
  const sol = payload.sol || rpd.sol || {};

  const opMap = Object.assign({}, RC_OPERATORS);
  const opList = operators
    ? (Array.isArray(operators.data.list) ? operators.data.list
      : (operators.data.data && operators.data.data.list) || [])
    : [];
  opList.forEach((op) => { if (op && op.id != null && op.name) opMap[op.id] = op.name; });

  const name = rd.name || "未知玩家";
  /* 游戏 ID 只展示脱敏形态，账号唯一标识不落页面 */
  const gidRaw = String(rd.game_open_id || rp.openid || "");
  const gid = gidRaw.length > 8 ? `${gidRaw.slice(0, 4)}****${gidRaw.slice(-4)}` : (gidRaw ? "****" : "—");
  const avatar = safeUrl(rd.icon || rp.icon || "");
  const level = rd.level || "";
  const score = Number(stats.rankpoint || 0);
  const tier = rcTier(score);
  const total = Number(stats.solTotalFight || stats.solTotal || 0);
  const kills = Number(stats.solTotalKill || 0);
  const escape = Number(stats.solTotalEscape || 0);
  const kdRaw = stats.solKdratio;
  const kd = kdRaw == null || kdRaw === "" ? "—" : (Number(kdRaw) ? Number(kdRaw).toFixed(2) : "0");
  const hours = Number(stats.solDuration || 0) ? (Number(stats.solDuration) / 3600).toFixed(1) : "—";
  const fixed = rp.noncurrentAsset != null ? rp.noncurrentAsset : rd.noncurrentAsset;
  const liquid = rp.currentAsset != null ? rp.currentAsset : rd.currentAsset;
  const totalAssets = (Number(fixed) || 0) + (Number(liquid) || 0);
  const reward = rp.hafcoinnum != null ? rp.hafcoinnum : rd.hafcoinnum;
  const plr = sol.profit_loss_ratio;
  const brick = Number(sol.total_bring_mandelbrick || 0);

  const rawList = record ? ((record.data.data && record.data.data.list) || record.data.list || []) : [];
  const battles = (Array.isArray(rawList) ? rawList : []).map((x) => rcBattle(x, opMap));

  const heroMap = {};
  battles.forEach((b) => {
    if (b.hero === "—") return;
    if (!heroMap[b.hero]) heroMap[b.hero] = { name: b.hero, fights: 0, kills: 0, out: 0 };
    heroMap[b.hero].fights += 1;
    heroMap[b.hero].kills += b.kills;
    if (b.out) heroMap[b.hero].out += 1;
  });
  const heroes = Object.values(heroMap).sort((a, b) => b.fights - a.fights || b.kills - a.kills);

  const isMock = !!(role && role.mock) || !!(report && report.mock) || !!(record && record.mock);

  body.innerHTML = `
    <div class="card rc-player" style="margin-bottom:12px">
      <div class="rc-id">
        ${avatar
          ? `<img class="rc-avatar" src="${esc(avatar)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><span class="rc-avatar" style="display:none">${esc(name.slice(0, 1))}</span>`
          : `<span class="rc-avatar">${esc(name.slice(0, 1))}</span>`}
        <div style="min-width:0">
          <div class="rc-name">${esc(name)}${level ? `<em>Lv.${esc(level)}</em>` : ""}${isMock ? `<span class="tag">演示数据</span>` : ""}</div>
          <div class="rc-meta">ID ${esc(gid)}</div>
        </div>
      </div>
      <div class="rc-assets">
        <div class="rc-asset hl"><span>总资产</span><b>${esc(rcMoney(totalAssets))}</b></div>
        <div class="rc-asset"><span>流动资产</span><b>${esc(rcMoney(liquid))}</b></div>
        <div class="rc-asset"><span>固定资产</span><b>${esc(rcMoney(fixed))}</b></div>
      </div>
    </div>

    <div class="kpis">
      <div class="card kpi"><div class="label">段位</div><div class="value">${esc(tier)}</div><div class="foot">${fmtInt(score)} 分</div></div>
      <div class="card kpi"><div class="label">总场次</div><div class="value">${fmtInt(total)}</div><div class="foot">时长 ${esc(hours)} 小时</div></div>
      <div class="card kpi"><div class="label">撤离率</div><div class="value">${esc(rcRate(stats.solEscaperatio))}</div><div class="foot">撤离 ${fmtInt(escape)} 次</div></div>
      <div class="card kpi"><div class="label">战损比</div><div class="value">${esc(kd)}</div><div class="foot">总击杀 ${fmtInt(kills)}</div></div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-head"><h3>经济</h3></div>
        <div class="rc-list">
          <div class="rc-row"><span>赚损比</span><b class="${deltaClass(plr)}">${esc(plr != null && plr !== "" ? plr + "%" : "—")}</b></div>
          <div class="rc-row"><span>带出队友资产</span><b>${esc(stats.solCarryTeamMateassets ? rcMoney(stats.solCarryTeamMateassets) : "—")}</b></div>
          <div class="rc-row"><span>累计任务奖励</span><b>${esc(reward != null && reward !== "" ? rcMoney(reward) : "—")}</b></div>
          <div class="rc-row"><span>携带曼德砖</span><b>${fmtInt(brick)}</b></div>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>干员战绩</h3><span class="muted">${heroes.length} 名</span></div>
        <div class="rc-list" id="rc-heroes">${heroes.length ? heroes.map((h) => `
          <div class="rc-row"><span>${esc(h.name)}</span>
            <b>${h.fights} 场 · ${h.kills} 击杀 · ${h.fights ? Math.round((h.out / h.fights) * 100) : 0}% 撤离</b></div>`).join("")
          : `<div class="empty">暂无干员数据</div>`}
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-head"><h3>最近对局</h3><span class="muted">${battles.length} 场</span></div>
      ${battles.length ? `
      <div class="table-wrap"><table class="table">
        <thead><tr>
          <th>地图</th><th>时间</th><th class="hide-sm">干员</th><th class="right">击杀</th>
          <th class="right">带出价值</th><th class="right">盈亏</th>
          <th class="hide-sm right">藏品</th><th class="hide-sm right">时长</th>
        </tr></thead>
        <tbody>${battles.map((b) => `
          <tr>
            <td><div class="name">${esc(b.map)}</div>${b.out ? `<div class="meta">撤离</div>` : `<div class="meta">未撤离</div>`}</td>
            <td class="mono muted nobreak">${esc(b.date || "—")}</td>
            <td class="hide-sm">${esc(b.hero)}</td>
            <td class="right num">${fmtInt(b.kills)}</td>
            <td class="right num">${b.gain ? esc(rcMoney(b.gain)) : "—"}</td>
            <td class="right"><span class="delta ${deltaClass(b.profit)}">${b.profit ? esc((b.profit > 0 ? "+" : "") + rcMoney(b.profit)) : "—"}</span></td>
            <td class="hide-sm right num">${b.cols == null ? "—" : b.cols}</td>
            <td class="hide-sm right muted nobreak">${b.mins ? b.mins + " 分" : "—"}</td>
          </tr>`).join("")}
        </tbody></table></div>` : `<div class="empty">暂无对局记录</div>`}
      <div class="rc-foot">
        <button class="btn" id="rc-refresh">刷新</button>
        <button class="btn" id="rc-exit">退出授权</button>
      </div>
    </div>`;

  $("#rc-refresh").addEventListener("click", () => rcLoad());
  $("#rc-exit").addEventListener("click", () => {
    rcSaveAuth(null);
    rcStop();
    rcRenderAuth($("#view"));
  });
}

/* ---------------- 路由 ---------------- */
const VIEWS = {
  market: viewMarket,
  trade: viewTrade,
  ammo: viewAmmo,
  preparedness: viewPreparedness,
  crafting: viewCrafting,
  record: viewRecord,
};

async function route() {
  const raw = (location.hash || "#/market").replace(/^#\/?/, "");
  const view = VIEWS[raw] ? raw : "market";
  state.view = view;
  state.page = 1;
  state.errEpoch = false;
  state.stale = "";
  paintStale();
  $$("#nav .nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  const root = $("#view");
  root.innerHTML = skeletonRows(6);
  if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
  $("#search-box").style.display =
    view === "trade" || view === "preparedness" || view === "crafting" ? "" : "none";
  $("#search-input").placeholder = view === "crafting" ? "搜索产出物，回车确认" : "搜索物品或弹药，回车确认";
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
    if (state.view === "preparedness") {
      loadPreparedness();
    } else if (state.view === "crafting") {
      loadCrafting();
    } else if (state.view === "trade") {
      loadTrade();
    } else {
      location.hash = "#/trade";
    }
  });

  window.addEventListener("hashchange", route);
}

function boot() {
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  const saved = localStorage.getItem("tdp-theme");
  if (saved) document.documentElement.dataset.theme = saved;
  else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    document.documentElement.dataset.theme = "dark";
  }
  const mark = $("#brand-mark");
  MARK_FALLBACK = mark ? mark.innerHTML : "";
  renderNav();
  bindShell();
  applySite();
  loadSite();
  route();
}

boot();