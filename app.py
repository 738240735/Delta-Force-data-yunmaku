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
import json
import os
import threading
import time
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
MOCK_DIR = WEB_DIR / "mock"

DEFAULT_BASE_URL = "https://api.yunmaku.com"
DEFAULT_CACHE_TTL = 60
DEFAULT_PORT = 8000

# 只开放这三个接口，路径写死，杜绝代理被当成任意请求转发器
ROUTES = {
    "/api/trade": "/v1/trade",
    "/api/ammo": "/v1/ammo",
    "/api/preparedness": "/v1/trade/preparedness",
}
MOCK_FILES = {
    "/api/trade": "trade.json",
    "/api/ammo": "ammo.json",
    "/api/preparedness": "preparedness.json",
}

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

_img_cache: "OrderedDict[str, tuple[bytes, str]]" = OrderedDict()
_img_lock = threading.Lock()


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
    if args.mock:
        cfg["api_key"] = ""
        cfg["mock"] = True
    cfg["mock"] = bool(cfg.get("mock")) or not cfg["api_key"]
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
    # 只在成功响应上写缓存，避免把余额不足/限流结果缓存住
    if ttl > 0 and meta.get("status") in (None, "200"):
        with _cache_lock:
            _cache[key] = (now, body, meta)
            if len(_cache) > 512:
                for old_key, _ in sorted(_cache.items(), key=lambda kv: kv[1][0])[:128]:
                    _cache.pop(old_key, None)
    return body, meta, False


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

        if path in ROUTES:
            body, meta, cached = fetch(path, parsed.query, self.config)
            status = int(meta.get("status") or 200)
            self._send(status, body, "application/json; charset=utf-8", {
                "Cache-Control": "no-store",
                "X-Cost": meta.get("cost", ""),
                "X-Balance": meta.get("balance", ""),
                "X-Cache": "hit" if cached else "miss",
                "X-Mock": meta.get("mock", ""),
            })
            return

        if path.startswith("/api/"):
            self._json_error(404, "接口不存在")
            return

        if path == "/img":
            self._serve_image(parsed.query)
            return

        self._serve_static(path)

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
        # 页面与代码每次都校验，保证改完代码刷新即生效；图片等静态资源可缓存
        fresh = target.suffix.lower() in (".html", ".json", ".css", ".js", ".svg")
        extra = {"Cache-Control": "no-cache" if fresh else "public, max-age=300"}
        self._send(200, body, ctype, extra)


def main() -> None:
    parser = argparse.ArgumentParser(description="三角洲数据展示平台")
    parser.add_argument("--port", type=int, default=0, help="监听端口，默认 8000")
    parser.add_argument("--host", default="", help="监听地址，默认 127.0.0.1")
    parser.add_argument("--mock", action="store_true", help="用内置样例数据离线演示")
    args = parser.parse_args()

    cfg = load_config(args)
    Handler.config = cfg
    server = ThreadingHTTPServer((cfg["host"], cfg["port"]), Handler)

    mode = "演示数据（未配置密钥）" if cfg["mock"] else f"实时数据 {cfg['base_url']}"
    print("三角洲数据展示平台已启动")
    print(f"  地址：http://{cfg['host']}:{cfg['port']}")
    print(f"  数据：{mode}　缓存 {cfg['cache_ttl']} 秒")
    if cfg["mock"]:
        print("  提示：把密钥写进 config.json 或环境变量 YUNMAKU_API_KEY 即可切换实时数据")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
        server.server_close()


if __name__ == "__main__":
    main()
