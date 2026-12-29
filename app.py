#!/usr/bin/env python3
"""云码库 · 三角洲数据展示平台（开源版）

零第三方依赖：标准库 http.server 托管静态页面，并把 /api/* 代理到云码库 API 网关。
密钥只保存在服务端，浏览器始终拿不到，也不会有跨域问题。

用法：
    python app.py                     # 读取 config.json / 环境变量
    python app.py --mock              # 用内置样例数据离线演示
    python app.py --port 8080         # 指定端口
"""

from __future__ import annotations

import argparse
import base64
import html
import json
import os
import re
import threading
import time
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.request import Request, urlopen

import admin
import wegame

ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
MOCK_DIR = WEB_DIR / "mock"

DEFAULT_BASE_URL = "https://api.yunmaku.com"
DEFAULT_CACHE_TTL = 60
DEFAULT_PORT = 8000

# 只开放这几个接口，路径写死，杜绝代理被当成任意请求转发器
ROUTES = {
    "/api/trade": "/v1/trade",
    "/api/ammo": "/v1/ammo",
    "/api/preparedness": "/v1/trade/preparedness",
    "/api/crafting": "/v1/crafting",
}
MOCK_FILES = {
    "/api/trade": "trade.json",
    "/api/ammo": "ammo.json",
    "/api/preparedness": "preparedness.json",
    "/api/crafting": "crafting.json",
}

# ---------------------------------------------------------------- 战绩查询
# 内置通道：用户用自己的手机 QQ 扫一次码，服务端直接向官方数据接口取
# 角色、资产与最近对局，不需要任何密钥，也不经过任何第三方服务。
# 凭证（openid / access_token）只留在服务端内存，浏览器只拿一个随机会话号。
RECORD_ACTIONS = {"qr", "status", "role", "report", "record", "operators"}
# 这几个 action 必须带登录凭证；凭证只走请求头，绝不拼进 URL（避免进日志/Referer）
RECORD_TOKEN_ACTIONS = {"status", "role", "report", "record"}
RECORD_QUEUES = {"sol"}
RECORD_TOKEN_RE = re.compile(r"^[A-Za-z0-9_\-]{8,160}$")
RECORD_AFTER_RE = re.compile(r"^[0-9A-Za-z:.\-+ ]{4,40}$")
RECORD_MOCK_FILES = {
    "role": "record-role.json",
    "report": "record-report.json",
    "record": "record-list.json",
    "operators": "record-operators.json",
}
RECORD_TIMEOUT = 30
RECORD_OPERATORS_TTL = 3600

_record_cache: dict[str, tuple[float, bytes]] = {}
_record_lock = threading.Lock()
_mock_polls: dict[str, int] = {}
# 扫码会话（内置通道）：token -> QQ 登录会话，凭证只在服务端内存里
_sessions = wegame.SessionStore()

# 图片代理：只允许抓取这些域名的图（接口返回的 icon_url 就来自这里），
# 走同源转发可以避开第三方图床的防盗链与直连不稳定。
IMAGE_HOSTS = {"playerhub.df.qq.com"}
IMAGE_MAX_BYTES = 4 * 1024 * 1024
IMAGE_CACHE_LIMIT = 256

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
}

_cache: dict[str, tuple[float, bytes, dict]] = {}
_cache_lock = threading.Lock()

# 最近一次成功的数据：落盘保存，接口不可用时用它兜底，并带上取数时间
SNAP_PATH = ROOT / "cache" / "snapshots.json"
SNAP_MAX_AGE = 6 * 3600     # 超过这个时长的快照不再充当兜底
SNAP_WRITE_GAP = 5.0        # 同一查询最短落盘间隔，避免频繁写盘

_snap: dict[str, dict] = {}
_snap_written: dict[str, float] = {}
_snap_lock = threading.Lock()

_img_cache: "OrderedDict[str, tuple[bytes, str]]" = OrderedDict()
_img_lock = threading.Lock()


# ---------------------------------------------------------------- 快照
def load_snaps() -> None:
    try:
        data = json.loads(SNAP_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if not isinstance(data, dict):
        return
    with _snap_lock:
        for key, item in data.items():
            if isinstance(item, dict) and item.get("body"):
                _snap[key] = item


def save_snaps() -> None:
    try:
        SNAP_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = SNAP_PATH.with_name(SNAP_PATH.name + ".tmp")
        tmp.write_text(json.dumps(_snap, ensure_ascii=False), encoding="utf-8")
        tmp.replace(SNAP_PATH)
    except OSError as exc:
        print(f"[warn] 快照写盘失败：{exc}")


def clear_caches() -> None:
    """后台改了数据源/密钥后清空内存缓存与旧快照，避免展示上一个源的数据。"""
    with _cache_lock:
        _cache.clear()
    with _snap_lock:
        _snap.clear()
        _snap_written.clear()
        save_snaps()


def snap_put(key: str, body: bytes) -> None:
    now = time.time()
    if now - _snap_written.get(key, 0) < SNAP_WRITE_GAP:
        return
    _snap_written[key] = now
    with _snap_lock:
        _snap[key] = {"at": now, "body": body.decode("utf-8", "replace")}
        if len(_snap) > 256:
            for old_key, _ in sorted(_snap.items(), key=lambda kv: kv[1].get("at", 0))[:64]:
                _snap.pop(old_key, None)
        save_snaps()


def snap_get(key: str) -> dict | None:
    with _snap_lock:
        hit = dict(_snap[key]) if key in _snap else None
    if not hit:
        return None
    if time.time() - float(hit.get("at") or 0) > SNAP_MAX_AGE:
        return None
    return hit


def mark_stale(body: bytes, at: float) -> bytes:
    """给兜底数据打上时间戳，页面据此提示「这是最近一次成功取到的数据」。"""
    try:
        payload = json.loads(body.decode("utf-8-sig", "replace"))
    except ValueError:
        return body
    if not isinstance(payload, dict):
        return body
    when = time.strftime("%m-%d %H:%M", time.localtime(at))
    payload["stale"] = True
    payload["snapshot_at"] = when
    payload["message"] = f"数据服务暂时不可用，当前展示最近一次成功取到的数据（{when}）"
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


# ---------------------------------------------------------------- 配置
def load_config(args: argparse.Namespace) -> dict:
    cfg = {
        "base_url": DEFAULT_BASE_URL,
        "api_key": "",
        "cache_ttl": DEFAULT_CACHE_TTL,
        "port": DEFAULT_PORT,
        "host": "127.0.0.1",
    }
    conf_file = ROOT / "config.json"
    if conf_file.exists():
        try:
            cfg.update(json.loads(conf_file.read_text(encoding="utf-8")))
        except (ValueError, OSError) as exc:
            print(f"[warn] config.json 解析失败，改用默认配置：{exc}")

    cfg["base_url"] = os.environ.get("YUNMAKU_BASE_URL") or cfg["base_url"]
    cfg["api_key"] = os.environ.get("YUNMAKU_API_KEY") or cfg["api_key"]
    cfg["port"] = int(os.environ.get("PORT") or cfg["port"])
    cfg["host"] = os.environ.get("HOST") or cfg["host"]
    cfg["cache_ttl"] = int(os.environ.get("CACHE_TTL") or cfg["cache_ttl"])

    if args.port:
        cfg["port"] = args.port
    if args.host:
        cfg["host"] = args.host
    force_mock = bool(cfg.get("mock")) or bool(args.mock)
    if force_mock:
        cfg["api_key"] = ""
    cfg["mock"] = force_mock or not cfg["api_key"]
    # 战绩只有一条通道：项目自带的扫码授权 + 官方数据接口，不需要任何密钥。
    cfg["record_mock"] = force_mock
    return cfg


# ---------------------------------------------------------------- 数据源
def mock_response(route: str, query: dict) -> bytes:
    """离线演示：读内置样例，并按页大小/关键词做最小过滤。"""
    name = MOCK_FILES[route]
    path = MOCK_DIR / name
    if not path.exists():
        return json.dumps({"code": 500, "message": "缺少演示数据", "data": None},
                          ensure_ascii=False).encode("utf-8")
    payload = json.loads(path.read_text(encoding="utf-8-sig"))
    data = payload.get("data") or {}
    if "recipes" in data:
        return mock_crafting(payload, data, query)

    items = data.get("items") or []

    keyword = (query.get("keyword") or [""])[0].strip()
    if keyword:
        items = [i for i in items if keyword in str(i.get("name", ""))]
    try:
        size = max(1, min(int((query.get("page_size") or ["50"])[0]), 200))
        page = max(1, int((query.get("page") or ["1"])[0]))
    except ValueError:
        size, page = 50, 1
    total = len(items)
    data["items"] = items[(page - 1) * size: page * size]
    data["page"] = page
    data["page_size"] = size
    data["total"] = total
    payload["data"] = data
    payload["total"] = total
    payload["from_cache"] = True
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


def _one(query: dict, name: str) -> str:
    return str((query.get(name) or [""])[0]).strip()


def mock_crafting(payload: dict, data: dict, query: dict) -> bytes:
    """演示模式下的制造配方：按制造台、等级、关键词、排序与分页过滤，逻辑与网关一致。"""
    rows = data.get("recipes") or []

    place = _one(query, "place")
    if place:
        rows = [r for r in rows if r.get("place") == place]
    level = _one(query, "required_level")
    if level:
        rows = [r for r in rows if str(r.get("required_level") or "") == level]
    keyword = _one(query, "keyword")
    if keyword:
        rows = [r for r in rows if keyword.lower() in str((r.get("output") or {}).get("name") or "").lower()]
    category = _one(query, "category")
    if category:
        rows = [r for r in rows if (r.get("output") or {}).get("category") == category]
    missing = _one(query, "has_missing_price")
    if missing:
        want = missing.lower() == "true"
        rows = [r for r in rows if bool(r.get("has_missing_price")) == want]

    sort = _one(query, "sort")
    if sort in ("estimated_profit", "profit_per_hour", "period_hours",
                "today_max_profit", "seven_day_max_profit", "estimated_revenue"):
        reverse = _one(query, "order") != "asc"
        # 缺价格的配方永远排在最后，避免首屏全是没有利润的行
        rows = sorted(rows, key=lambda r: (
            r.get(sort) is None,
            -(r.get(sort) or 0) if reverse else (r.get(sort) or 0),
        ))

    try:
        size = max(1, min(int((query.get("page_size") or ["50"])[0]), 200))
        page = max(1, int((query.get("page") or ["1"])[0]))
    except ValueError:
        size, page = 50, 1
    total = len(rows)
    data["recipes"] = rows[(page - 1) * size: page * size]
    data["page"] = page
    data["page_size"] = size
    data["total"] = total
    payload["data"] = data
    payload["total"] = total
    payload["from_cache"] = True
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


def upstream_response(route: str, query: str, cfg: dict) -> tuple[bytes, dict]:
    url = cfg["base_url"].rstrip("/") + ROUTES[route]
    if query:
        url += "?" + query
    req = Request(url, headers={
        "X-API-Key": cfg["api_key"],
        "Accept": "application/json",
        "User-Agent": "triangle-data-platform/1.0 (+https://github.com/)",
    })
    try:
        with urlopen(req, timeout=25) as resp:
            body = resp.read()
            meta = {
                "cost": resp.headers.get("X-Billing-Cost", ""),
                "balance": resp.headers.get("X-Billing-Balance", ""),
            }
            return body, meta
    except HTTPError as exc:
        body = exc.read()
        meta = {
            "cost": exc.headers.get("X-Billing-Cost", ""),
            "balance": exc.headers.get("X-Billing-Balance", ""),
            "status": str(exc.code),
        }
        if not body:
            body = json.dumps({"code": exc.code, "message": "上游返回空响应", "data": None},
                              ensure_ascii=False).encode("utf-8")
        return body, meta
    except URLError as exc:
        body = json.dumps({"code": 502, "message": f"连接数据服务失败：{exc.reason}", "data": None},
                          ensure_ascii=False).encode("utf-8")
        return body, {"status": "502"}


def fetch(route: str, query: str, cfg: dict) -> tuple[bytes, dict, bool]:
    """返回 (body, meta, from_cache)。同一查询在 TTL 内复用，省点数。"""
    if cfg["mock"]:
        return mock_response(route, parse_qs(query)), {"mock": "1"}, False

    key = route + "?" + query
    ttl = int(cfg["cache_ttl"])
    now = time.time()
    if ttl > 0:
        with _cache_lock:
            hit = _cache.get(key)
            if hit and now - hit[0] < ttl:
                return hit[1], dict(hit[2], cached="1"), True

    body, meta = upstream_response(route, query, cfg)

    if meta.get("status") in (None, "200"):
        # 只在成功响应上写缓存与快照，避免把余额不足/限流结果当成正常数据
        snap_put(key, body)
        if ttl > 0:
            with _cache_lock:
                _cache[key] = (now, body, meta)
                if len(_cache) > 512:
                    for old_key, _ in sorted(_cache.items(), key=lambda kv: kv[1][0])[:128]:
                        _cache.pop(old_key, None)
        return body, meta, False

    # 接口失败：用最近一次成功的快照兜底，页面会显示取数时间（对外仍是正常响应）
    snap = snap_get(key)
    if snap:
        return mark_stale(snap["body"].encode("utf-8"), float(snap.get("at") or 0)), \
            dict(meta, status="200", stale="1", snapshot_at=str(snap.get("at") or 0)), False
    return body, meta, False


# ---------------------------------------------------------------- 战绩查询
def json_bytes(code: int, message: str) -> bytes:
    return json.dumps({"code": code, "message": message, "data": None},
                      ensure_ascii=False).encode("utf-8")


def scrub_upstream(body: bytes) -> bytes:
    """上游把内部地址、堆栈带进 message 时统一换成一句对外文案，不在页面暴露服务细节。"""
    try:
        payload = json.loads(body.decode("utf-8", "replace"))
    except ValueError:
        return json_bytes(502, "战绩服务暂时不可用，请稍后重试")
    if not isinstance(payload, dict):
        return json_bytes(502, "战绩服务暂时不可用，请稍后重试")
    raw = str(payload.get("message") or payload.get("msg") or "")
    if re.search(r"https?://|Traceback|File \"|X-Framework-Token|X-API-Key", raw, re.I):
        payload["message"] = "战绩服务暂时不可用，请稍后重试"
        if "msg" in payload:
            payload["msg"] = payload["message"]
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


def mock_qr_svg() -> str:
    """演示用的伪二维码：定位块 + 点阵 + 中心「演示」标记，纯本地生成。"""
    size, cell, pad = 21, 9, 6
    side = size * cell + pad * 2
    parts = [f'<rect width="{side}" height="{side}" fill="#ffffff"/>']
    for ox, oy in ((0, 0), (size - 7, 0), (0, size - 7)):
        parts.append(f'<rect x="{pad + ox * cell}" y="{pad + oy * cell}" width="{7 * cell}" height="{7 * cell}" fill="#11151c"/>')
        parts.append(f'<rect x="{pad + (ox + 1) * cell}" y="{pad + (oy + 1) * cell}" width="{5 * cell}" height="{5 * cell}" fill="#ffffff"/>')
        parts.append(f'<rect x="{pad + (ox + 2) * cell}" y="{pad + (oy + 2) * cell}" width="{3 * cell}" height="{3 * cell}" fill="#11151c"/>')
    for y in range(size):
        for x in range(size):
            if (x < 8 and y < 8) or (x > size - 9 and y < 8) or (x < 8 and y > size - 9):
                continue
            if 7 <= x <= 13 and 7 <= y <= 13:
                continue
            if (x * 5 + y * 3 + x * y) % 7 < 3:
                parts.append(f'<rect x="{pad + x * cell}" y="{pad + y * cell}" width="{cell - 1}" height="{cell - 1}" fill="#11151c"/>')
    cx = pad + 7 * cell
    parts.append(f'<rect x="{cx}" y="{cx}" width="{7 * cell}" height="{7 * cell}" rx="7" fill="#ffffff"/>')
    parts.append(f'<text x="{cx + 31}" y="{cx + 44}" text-anchor="middle" font-family="sans-serif" '
                 f'font-size="13" font-weight="600" fill="#2470c4">演示</text>')
    return ("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"%d\" height=\"%d\" viewBox=\"0 0 %d %d\">%s</svg>"
            % (side, side, side, side, "".join(parts)))


def record_mock(action: str, query: dict) -> bytes:
    """离线演示：二维码给一张占位图，状态模拟一次等待，其余读内置样例。"""
    raw_token = str((query.get("token") or [""])[0] or "")
    if action == "qr":
        platform = "wx" if str((query.get("platform") or [""])[0]) == "wx" else "qq"
        data = {
            "expire": int(time.time() * 1000) + 120000,
            "frameworkToken": "mocktoken0000demo",
            "platform": platform,
            "qr_image": "data:image/svg+xml;base64," + base64.b64encode(mock_qr_svg().encode("utf-8")).decode("ascii"),
        }
        return json.dumps({"code": 0, "message": "成功（演示数据）", "data": data},
                          ensure_ascii=False).encode("utf-8")
    if action == "status":
        # 第一次轮询停一秒再放行，方便看清二维码与倒计时
        token = (raw_token or "")
        hits = _mock_polls.get(token, 0) + 1
        _mock_polls[token] = hits
        return json.dumps({"code": 0, "message": "成功（演示数据）",
                           "data": {"code": 0, "msg": "等待扫码" if hits < 2 else "扫码成功",
                                    "status": "pending" if hits < 2 else "done",
                                    "expire": int(time.time() * 1000) + 120000}},
                          ensure_ascii=False).encode("utf-8")

    path = MOCK_DIR / RECORD_MOCK_FILES[action]
    if not path.exists():
        return json_bytes(500, "缺少演示数据")
    payload = json.loads(path.read_text(encoding="utf-8-sig"))
    if action == "record":
        try:
            size = max(1, min(int((query.get("size") or ["20"])[0]), 20))
        except ValueError:
            size = 20
        data = payload.get("data") or {}
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        items = inner.get("list") or []
        inner["list"] = items[:size]
        if isinstance(data.get("data"), dict):
            data["data"] = inner
        else:
            payload["data"] = inner
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


def record_official(action: str, params: dict, cfg: dict) -> tuple[bytes, dict]:
    """内置通道：直连官方数据接口，不需要任何密钥。

    凭证（openid / access_token）只存在服务端内存的会话里，浏览器只拿到一个
    随机会话号；退出授权后再用这个会话号就查不到任何东西。
    """
    try:
        if action == "qr":
            platform = "wx" if (params.get("platform") or "").lower() in ("wx", "wechat", "weixin") else "qq"
            token, session = _sessions.create(platform)
            info = session.start()
            info["frameworkToken"] = token
            info["platform"] = platform
            return (json.dumps({"code": 0, "message": "成功", "data": info},
                               ensure_ascii=False).encode("utf-8"), {})

        if action == "operators":
            return (json.dumps(wegame.fetch_operators(), ensure_ascii=False).encode("utf-8"), {})

        session = _sessions.get(params.get("token", ""))
        if not session:
            return json_bytes(401, "登录状态已失效，请重新扫码"), {"status": "401"}

        if action == "status":
            state = session.poll()
            if state["state"] == "done":
                info = session.finish(state)
                data = {"code": 0, "msg": "登录成功", "status": "done",
                        "expire": info.get("expire", 0)}
            else:
                data = {"code": 0, "msg": state.get("msg", ""),
                        "status": state["state"],
                        "expire": int(time.time() * 1000) + 120000}
            return (json.dumps({"code": 0, "message": "成功", "data": data},
                               ensure_ascii=False).encode("utf-8"), {})

        if not session.openid or not session.access_token:
            return json_bytes(401, "登录状态已失效，请重新扫码"), {"status": "401"}

        if action == "role":
            info = wegame.ide({"iChartId": "317814", "iSubChartId": "317814",
                               "sIdeToken": "QIRBwm", "seasonid": "0"},
                              session.openid, session.access_token, session.acctype)
            payload = wegame.build_role(info)
            payload["data"]["data"]["payload"]["openid"] = session.openid
            return (json.dumps(payload, ensure_ascii=False).encode("utf-8"), {})

        if action == "report":
            info = wegame.ide({"iChartId": "317814", "iSubChartId": "317814",
                               "sIdeToken": "QIRBwm", "seasonid": "0"},
                              session.openid, session.access_token, session.acctype)
            payload = wegame.build_report(info)
            return (json.dumps(payload, ensure_ascii=False).encode("utf-8"), {})

        if action == "record":
            resp = wegame.ide({"iChartId": "319386", "iSubChartId": "319386",
                               "sIdeToken": "zMemOt", "type": "4", "page": "1"},
                              session.openid, session.access_token, session.acctype)
            payload = wegame.build_record(resp, int(params.get("size") or 20))
            return (json.dumps(payload, ensure_ascii=False).encode("utf-8"), {})

        return json_bytes(404, "接口不存在"), {"status": "404"}
    except wegame.LoginError as exc:
        return json_bytes(502, str(exc)), {"status": "502"}
    except (URLError, OSError) as exc:
        print(f"[warn] 战绩官方接口连接失败：{exc}")
        return json_bytes(502, "战绩服务暂时不可用，请稍后重试"), {"status": "502"}


def record_response(action: str, params: dict, cfg: dict) -> tuple[bytes, dict]:
    """operators 是静态对照表，缓存一小时；其余每次实时取（数据跟着账号走）。"""
    if action != "operators":
        return record_official(action, params, cfg)

    now = time.time()
    with _record_lock:
        hit = _record_cache.get(action)
        if hit and now - hit[0] < RECORD_OPERATORS_TTL:
            return hit[1], {"cached": "1"}
    body, meta = record_official(action, params, cfg)
    if meta.get("status") in (None, "200"):
        with _record_lock:
            _record_cache[action] = (now, body)
    return body, meta


# ---------------------------------------------------------------- 图片
def fetch_image(target: str) -> tuple[bytes, str] | tuple[None, None]:
    """按白名单抓取图标并缓存；返回 (内容, Content-Type)。"""
    target = (target or "").strip()
    if not target or len(target) > 512:
        return None, None
    parsed = urlparse(target)
    if parsed.scheme != "https" or parsed.hostname not in IMAGE_HOSTS:
        return None, None

    with _img_lock:
        hit = _img_cache.get(target)
        if hit:
            _img_cache.move_to_end(target)
            return hit

    req = Request(target, headers={
        "User-Agent": "Mozilla/5.0 (compatible; triangle-data-platform/1.0)",
        "Referer": "https://playerhub.df.qq.com/",
        "Accept": "image/avif,image/webp,image/png,image/*;q=0.8",
    })
    try:
        with urlopen(req, timeout=15) as resp:
            body = resp.read(IMAGE_MAX_BYTES)
            ctype = resp.headers.get("Content-Type", "image/png")
    except (HTTPError, URLError, OSError):
        return None, None
    if not body or not ctype.startswith("image/"):
        return None, None

    with _img_lock:
        _img_cache[target] = (body, ctype)
        if len(_img_cache) > IMAGE_CACHE_LIMIT:
            for _ in range(len(_img_cache) - IMAGE_CACHE_LIMIT):
                _img_cache.popitem(last=False)
    return body, ctype


# ---------------------------------------------------------------- 站点信息
_meta_cache = {"at": 0.0, "title": "", "desc": ""}


def site_meta() -> tuple[str, str]:
    """后台填的站点标题与描述，2 秒内复用，避免每次请求都读盘。"""
    now = time.time()
    if now - _meta_cache["at"] < 2:
        return _meta_cache["title"], _meta_cache["desc"]
    try:
        site = admin.load().get("site") or {}
    except Exception:  # 配置文件异常时退回默认文案，不影响页面
        site = {}
    title = str(site.get("title") or site.get("name") or "").strip()
    desc = str(site.get("description") or "").strip()
    _meta_cache.update({"at": now, "title": title, "desc": desc})
    return title, desc


def inject_site_meta(body: bytes) -> bytes:
    """把首页的 title / meta description 换成后台配置，方便搜索引擎与分享卡片取到。"""
    title, desc = site_meta()
    try:
        text = body.decode("utf-8")
    except UnicodeDecodeError:
        return body
    if title:
        text = re.sub(r"<title>.*?</title>",
                      lambda _m: f"<title>{html.escape(title)}</title>",
                      text, count=1, flags=re.S)
    if desc:
        text = re.sub(r'(<meta name="description" content=")[^"]*(")',
                      lambda m: m.group(1) + html.escape(desc, quote=True) + m.group(2),
                      text, count=1)
    return text.encode("utf-8")


# ---------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    server_version = "TriangleData/1.0"
    sys_version = ""
    config: dict = {}

    def log_message(self, fmt: str, *args) -> None:  # 精简访问日志
        print(f"{self.address_string()} {fmt % args}")

    # -- 工具 --
    def _send(self, status: int, body: bytes, ctype: str, extra: dict | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            if v:
                self.send_header(k, str(v))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json_error(self, status: int, message: str) -> None:
        body = json.dumps({"code": status, "message": message, "data": None},
                          ensure_ascii=False).encode("utf-8")
        self._send(status, body, "application/json; charset=utf-8")

    # -- 路由 --
    def do_HEAD(self) -> None:  # noqa: N802
        self.do_GET()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path

        if self.config.pop("_clear_cache", False):
            clear_caches()

        if path in ("/admin", "/admin/"):
            self._serve_static("/admin.html")
            return

        # /api/site（公开）与 /api/admin/*（后台）都交给 admin 模块
        if admin.handle(self, "GET", path, self.config):
            return

        if path in ROUTES:
            body, meta, cached = fetch(path, parsed.query, self.config)
            status = int(meta.get("status") or 200)
            self._send(status, body, "application/json; charset=utf-8", {
                "Cache-Control": "no-store",
                "X-Cost": meta.get("cost", ""),
                "X-Balance": meta.get("balance", ""),
                "X-Cache": "hit" if cached else "miss",
                "X-Mock": meta.get("mock", ""),
                "X-Stale": meta.get("stale", ""),
                "X-Snapshot-At": meta.get("snapshot_at", ""),
            })
            return

        if path.startswith("/api/record/"):
            self._serve_record(path[len("/api/record/"):], parsed.query)
            return

        if path.startswith("/api/"):
            self._json_error(404, "接口不存在")
            return

        if path == "/img":
            self._serve_image(parsed.query)
            return

        self._serve_static(path)

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        if self.config.pop("_clear_cache", False):
            clear_caches()
        if admin.handle(self, "POST", parsed.path, self.config):
            return
        self._json_error(405, "方法不允许")

    def _serve_record(self, action: str, query: str) -> None:
        """战绩代理：只认白名单 action 与固定参数名，凭证改走请求头。"""
        if action not in RECORD_ACTIONS:
            self._json_error(404, "接口不存在")
            return

        raw = parse_qs(query)
        if self.config.get("record_mock"):
            self._send(200, record_mock(action, raw), "application/json; charset=utf-8",
                       {"Cache-Control": "no-store", "X-Mock": "1"})
            return

        params: dict[str, str] = {}
        if action == "qr":
            platform = (raw.get("platform") or ["qq"])[0].strip().lower()
            params["platform"] = "wx" if platform in ("wx", "wechat", "weixin", "wechat") else "qq"

        if action in RECORD_TOKEN_ACTIONS:
            token = (raw.get("token") or [""])[0].strip()
            if not RECORD_TOKEN_RE.match(token):
                self._json_error(400, "登录凭证无效，请重新扫码")
                return
            params["token"] = token

        if action in ("report", "record"):
            queue = (raw.get("queue") or ["sol"])[0].strip().lower()
            params["queue"] = queue if queue in RECORD_QUEUES else "sol"

        if action == "record":
            try:
                size = max(1, min(int((raw.get("size") or ["20"])[0]), 20))
            except ValueError:
                size = 20
            params["size"] = str(size)
            after = (raw.get("after") or [""])[0].strip()
            if after and RECORD_AFTER_RE.match(after):
                params["after"] = after

        body, meta = record_response(action, params, self.config)
        status = int(meta.get("status") or 200)
        if status not in (200, 400, 401, 403, 404, 429, 500, 502, 503):
            status = 502
        self._send(status, body, "application/json; charset=utf-8", {
            "Cache-Control": "no-store",
            "X-Cache": "hit" if meta.get("cached") else "miss",
        })

    def _serve_image(self, query: str) -> None:
        target = (parse_qs(query).get("u") or [""])[0]
        body, ctype = fetch_image(target)
        if not body:
            self._send(404, b"", "image/png", {"Cache-Control": "no-store"})
            return
        self._send(200, body, ctype, {"Cache-Control": "public, max-age=86400"})

    def _serve_static(self, path: str) -> None:
        if path in ("", "/"):
            path = "/index.html"
        rel = path.lstrip("/")
        if ".." in rel or rel.startswith("/"):
            self._json_error(400, "非法路径")
            return
        target = (WEB_DIR / rel).resolve()
        try:
            target.relative_to(WEB_DIR)
        except ValueError:
            self._json_error(403, "禁止访问")
            return
        if not target.is_file():
            self._json_error(404, "页面不存在")
            return
        ctype = MIME.get(target.suffix.lower(), "application/octet-stream")
        body = target.read_bytes()
        if target.name == "index.html":
            body = inject_site_meta(body)
        # 页面与代码每次都校验，保证改完代码刷新即生效；图片等静态资源可缓存
        fresh = target.suffix.lower() in (".html", ".json", ".css", ".js", ".svg")
        extra = {"Cache-Control": "no-cache" if fresh else "public, max-age=300"}
        if target.name in ("index.html", "admin.html"):
            extra["X-Frame-Options"] = "DENY"
        self._send(200, body, ctype, extra)


def main() -> None:
    parser = argparse.ArgumentParser(description="三角洲数据展示平台")
    parser.add_argument("--port", type=int, default=0, help="监听端口，默认 8000")
    parser.add_argument("--host", default="", help="监听地址，默认 127.0.0.1")
    parser.add_argument("--mock", action="store_true", help="用内置样例数据离线演示")
    args = parser.parse_args()

    cfg = load_config(args)
    Handler.config = cfg
    load_snaps()
    admin.bootstrap()
    server = ThreadingHTTPServer((cfg["host"], cfg["port"]), Handler)

    mode = "演示数据（未配置密钥）" if cfg["mock"] else f"实时数据 {cfg['base_url']}"
    print("三角洲数据展示平台已启动")
    print(f"  地址：http://{cfg['host']}:{cfg['port']}")
    print(f"  数据：{mode}　缓存 {cfg['cache_ttl']} 秒")
    print("  战绩：" + ("演示数据（--mock）" if cfg["record_mock"] else "内置通道（手机 QQ 扫码，无需密钥）"))
    if cfg["mock"]:
        print("  提示：把密钥写进 config.json 或环境变量 YUNMAKU_API_KEY 即可切换实时数据")
    elif _snap:
        print(f"  兜底：已加载 {len(_snap)} 份快照，接口不可用时展示最近一次成功数据")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
        server.server_close()


if __name__ == "__main__":
    main()
