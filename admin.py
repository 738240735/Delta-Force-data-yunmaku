"""后台管理：站点信息、公告、接口与密钥、管理员密码。

零第三方依赖，状态落盘到 site.json（站点信息 / 公告 / 密码哈希）。
密钥仍保存在 config.json，后台只做读写，不把明文回显给浏览器。
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
SITE_PATH = ROOT / "site.json"
CONFIG_PATH = ROOT / "config.json"
INIT_PATH = ROOT / "cache" / "admin-initial.txt"
LOGO_DIR = ROOT / "web" / "assets" / "logo"
LOGO_MAX_BYTES = 512 * 1024      # 上传的 Logo 图片体积上限

SESSION_COOKIE = "tdp_admin"
SESSION_TTL = 8 * 3600          # 会话最长 8 小时
SESSION_IDLE = 2 * 3600         # 空闲 2 小时失效
LOGIN_WINDOW = 600              # 失败计数窗口
LOGIN_MAX_FAILS = 6             # 窗口内允许的失败次数
LOCK_SECONDS = 600              # 超限后锁定 10 分钟
PBKDF2_ROUNDS = 200_000
FALLBACK_PASSWORD = "123456"     # 首次部署的默认后台密码，登录后应立即改掉

DEFAULT_SITE = {
    "name": "三角洲数据",
    "subtitle": "",
    "logo": "",
    "title": "三角洲数据展示平台",
    "description": "三角洲行动数据看板：交易行实时价格、弹药行情指数、物品战备值差额、特勤处制造配方收益。",
    "footer_text": "",
    "footer_url": "",
    "footer_url_text": "",
}

LEVELS = {"info", "warn", "success"}

_lock = threading.RLock()
_sessions: dict[str, list[float]] = {}   # token -> [created, last_seen]
_fails: dict[str, list[float]] = {}
_locked: dict[str, float] = {}


# ---------------------------------------------------------------- 状态读写
def _blank() -> dict:
    return {
        "site": dict(DEFAULT_SITE),
        "announcements": [],
        "user": "admin",
        "password": None,
        "updated_at": 0,
    }


def load() -> dict:
    state = _blank()
    try:
        raw = json.loads(SITE_PATH.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return state
    if not isinstance(raw, dict):
        return state
    site = raw.get("site") if isinstance(raw.get("site"), dict) else {}
    state["site"].update({k: str(v) for k, v in site.items() if k in DEFAULT_SITE})
    anns = raw.get("announcements")
    state["announcements"] = [_clean_ann(a) for a in anns if isinstance(a, dict)] if isinstance(anns, list) else []
    state["user"] = str(raw.get("user") or "admin")
    state["password"] = str(raw["password"]) if raw.get("password") else None
    state["updated_at"] = float(raw.get("updated_at") or 0)
    return state


def save(state: dict) -> None:
    state["updated_at"] = time.time()
    body = json.dumps(state, ensure_ascii=False, indent=2).encode("utf-8")
    SITE_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = SITE_PATH.with_suffix(".tmp")
    tmp.write_bytes(body)
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    tmp.replace(SITE_PATH)


def _num(value, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _clean_ann(item: dict) -> dict:
    level = str(item.get("level") or "info").strip().lower()
    return {
        "id": str(item.get("id") or secrets.token_hex(6))[:32],
        "title": str(item.get("title") or "").strip()[:80],
        "body": str(item.get("body") or "").strip()[:400],
        "level": level if level in LEVELS else "info",
        "enabled": bool(item.get("enabled", True)),
        "created_at": _num(item.get("created_at"), time.time()) or time.time(),
        "expires_at": _num(item.get("expires_at"), 0.0),
    }


# ---------------------------------------------------------------- 密码
def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ROUNDS)
    return "pbkdf2_sha256${}${}${}".format(
        PBKDF2_ROUNDS,
        base64.b64encode(salt).decode(),
        base64.b64encode(dk).decode(),
    )


def verify_password(password: str, stored: str | None) -> bool:
    if not stored:
        return False
    try:
        algo, rounds, salt_b64, hash_b64 = stored.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        salt = base64.b64decode(salt_b64)
        want = base64.b64decode(hash_b64)
        got = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, int(rounds))
        return hmac.compare_digest(got, want)
    except (ValueError, TypeError):
        return False


def bootstrap() -> dict:
    """启动时调用：没有管理员密码就写入默认密码，并提示去哪里看。"""
    state = load()
    if not state["password"]:
        pw = os.environ.get("ADMIN_PASSWORD") or FALLBACK_PASSWORD
        state["password"] = hash_password(pw)
        save(state)
        INIT_PATH.parent.mkdir(parents=True, exist_ok=True)
        try:
            INIT_PATH.write_text(
                f"账号：{state['user']}\n初始密码：{pw}\n（登录后台后请立即修改）\n",
                encoding="utf-8",
            )
            os.chmod(INIT_PATH, 0o600)
        except OSError:
            pass
        print("=" * 62)
        print("  已初始化后台管理账号")
        print(f"  账号：{state['user']}")
        print(f"  初始密码：{pw}")
        print(f"  也写在 {INIT_PATH}")
        print("  打开 /admin 登录后请立即修改密码")
        print("=" * 62)
    return state


# ---------------------------------------------------------------- 会话
def _prune() -> None:
    now = time.time()
    for token, (created, seen) in list(_sessions.items()):
        if now - created > SESSION_TTL or now - seen > SESSION_IDLE:
            _sessions.pop(token, None)
    for ip, until in list(_locked.items()):
        if until < now:
            _locked.pop(ip, None)


def issue_session() -> str:
    token = secrets.token_urlsafe(32)
    now = time.time()
    _sessions[token] = [now, now]
    return token


def drop_session(token: str) -> None:
    _sessions.pop(token, None)


def _cookie_token(headers) -> str:
    raw = headers.get("Cookie") or ""
    for part in raw.split(";"):
        key, _, value = part.strip().partition("=")
        if key == SESSION_COOKIE:
            return value.strip()
    return ""


def authed(headers) -> bool:
    token = _cookie_token(headers)
    if not token:
        return False
    item = _sessions.get(token)
    if not item:
        return False
    created, seen = item
    now = time.time()
    if now - created > SESSION_TTL or now - seen > SESSION_IDLE:
        _sessions.pop(token, None)
        return False
    item[1] = now
    return True


# ---------------------------------------------------------------- 登录限速
def _client_ip(handler) -> str:
    return handler.client_address[0] if handler.client_address else "-"


def _locked_for(ip: str) -> int:
    until = _locked.get(ip)
    if not until:
        return 0
    left = int(until - time.time())
    if left <= 0:
        _locked.pop(ip, None)
        return 0
    return left


def _note_fail(ip: str) -> None:
    now = time.time()
    hits = [t for t in _fails.get(ip, []) if now - t < LOGIN_WINDOW]
    hits.append(now)
    _fails[ip] = hits
    if len(hits) >= LOGIN_MAX_FAILS:
        _locked[ip] = now + LOCK_SECONDS
        _fails[ip] = []


def _clear_fails(ip: str) -> None:
    _fails.pop(ip, None)
    _locked.pop(ip, None)


# ---------------------------------------------------------------- 对外数据
def public_payload() -> dict:
    """前台拿到的站点信息与公告，绝不包含密码与密钥。"""
    state = load()
    now = time.time()
    anns = []
    for a in state["announcements"]:
        if not a["enabled"]:
            continue
        if a["expires_at"] and a["expires_at"] <= now:
            continue
        anns.append({k: a[k] for k in ("id", "title", "body", "level", "created_at")})
    anns.sort(key=lambda a: a["created_at"], reverse=True)
    return {"site": state["site"], "announcements": anns[:6]}


def _mask_key(key: str) -> str:
    if not key:
        return ""
    if len(key) <= 8:
        return "*" * len(key)
    return key[:3] + "*" * 6 + key[-4:]


def admin_payload(config: dict) -> dict:
    state = load()
    return {
        "site": state["site"],
        "user": state["user"],
        "announcements": sorted(state["announcements"], key=lambda a: a["created_at"], reverse=True),
        "api": {
            "base_url": config.get("base_url", ""),
            "cache_ttl": config.get("cache_ttl", 60),
            "has_key": bool(config.get("api_key")),
            "key_hint": _mask_key(str(config.get("api_key") or "")),
            "mock": bool(config.get("mock")),
            "guard_same_origin": bool(config.get("guard_same_origin", True)),
            "trust_proxy": bool(config.get("trust_proxy", False)),
            "rate_limit": config.get("rate_limit", 60),
            "rate_window": config.get("rate_window", 60),
            "deep_limit": config.get("deep_limit", 600),
        },
        "updated_at": state["updated_at"],
        "password_default": verify_password(FALLBACK_PASSWORD, state["password"]),
    }


# ---------------------------------------------------------------- 响应工具
def _json(handler, status: int, payload: dict, extra: dict | None = None) -> None:
    body = json.dumps({"code": status if status >= 400 else 0, **payload},
                      ensure_ascii=False).encode("utf-8")
    handler._send(status, body, "application/json; charset=utf-8",
                  {"Cache-Control": "no-store", **(extra or {})})


def _bad(handler, message: str, status: int = 400) -> None:
    handler._send(status, json.dumps({"code": status, "message": message, "data": None},
                                     ensure_ascii=False).encode("utf-8"),
                  "application/json; charset=utf-8", {"Cache-Control": "no-store"})


def _body(handler, limit: int = 64 * 1024) -> dict:
    try:
        length = int(handler.headers.get("Content-Length") or 0)
    except ValueError:
        return {}
    if length <= 0 or length > limit:
        return {}
    try:
        raw = handler.rfile.read(length)
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, OSError):
        return {}
    return data if isinstance(data, dict) else {}


def _same_origin(handler) -> bool:
    """跨站 POST 直接拒绝；非浏览器请求（没有 Origin）放行。"""
    origin = handler.headers.get("Origin")
    if not origin:
        return True
    host = handler.headers.get("Host") or ""
    try:
        return urlparse(origin).netloc == host
    except ValueError:
        return False


# ---------------------------------------------------------------- 校验
URL_RE = re.compile(r"^https?://[\w.\-:]+(/[\w./\-]*)?$")
LOCAL_PATH_RE = re.compile(r"^/[\w./\-]+$")


def _clean_logo(value: str) -> str:
    """Logo 可以是外链，也可以是站内路径（/assets/logo/xxx.png）；空表示用默认图标。"""
    value = value.strip()
    if not value:
        return ""
    if len(value) > 200:
        raise ValueError("Logo 地址过长")
    if ".." in value:
        raise ValueError("Logo 地址不能包含 ..")
    if value.startswith("/"):
        if not LOCAL_PATH_RE.match(value):
            raise ValueError("站内 Logo 路径不合法")
        return value
    if not URL_RE.match(value):
        raise ValueError("Logo 必须是 http(s) 地址或站内路径")
    return value


def _clean_site(raw: dict, base: dict | None = None) -> dict:
    """未提交的字段保留旧值，避免只改一项时把其它字段冲回默认。"""
    base = base or DEFAULT_SITE
    site = {}
    for key, default in DEFAULT_SITE.items():
        value = raw.get(key)
        if value is None:
            site[key] = str(base.get(key) or default)
            continue
        value = str(value).strip()
        limit = 300 if key == "description" else (200 if key == "logo" else 60)
        site[key] = value[:limit]
    if not site["name"]:
        site["name"] = DEFAULT_SITE["name"]
    if site["footer_url"] and not URL_RE.match(site["footer_url"]):
        raise ValueError("页脚链接必须是 http(s) 地址")
    site["logo"] = _clean_logo(str(raw.get("logo") or ""))
    return site


# ---------------------------------------------------------------- 路由
def handle(handler, method: str, path: str, config: dict) -> bool:
    """处理 /api/admin/* 与 /api/site，命中返回 True。"""
    if path == "/api/site" and method == "GET":
        handler._send(200, json.dumps({"code": 0, "data": public_payload()},
                                      ensure_ascii=False).encode("utf-8"),
                      "application/json; charset=utf-8",
                      {"Cache-Control": "no-store"})
        return True

    if not path.startswith("/api/admin/"):
        return False

    action = path[len("/api/admin/"):].strip("/")
    with _lock:
        _prune()

        if action == "session" and method == "GET":
            _json(handler, 200, {"ok": authed(handler.headers)})
            return True

        if action == "login" and method == "POST":
            _login(handler, config)
            return True

        if action == "logout" and method == "POST":
            drop_session(_cookie_token(handler.headers))
            _json(handler, 200, {"ok": True},
                  {"Set-Cookie": f"{SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"})
            return True

        # 以下全部需要登录
        if not authed(handler.headers):
            _bad(handler, "请先登录后台", 401)
            return True

        if method == "POST" and not _same_origin(handler):
            _bad(handler, "来源校验失败", 403)
            return True

        if action == "settings" and method == "GET":
            _json(handler, 200, {"data": admin_payload(config)})
            return True

        if action == "settings" and method == "POST":
            _save_site(handler)
            return True

        if action == "api" and method == "POST":
            _save_api(handler, config)
            return True

        if action == "logo" and method == "POST":
            _save_logo(handler)
            return True

        if action == "announcements" and method == "POST":
            _save_ann(handler)
            return True

        if action == "password" and method == "POST":
            _change_password(handler)
            return True

        if action == "cache" and method == "POST":
            config["_clear_cache"] = True
            _json(handler, 200, {"ok": True})
            return True

        _bad(handler, "接口不存在", 404)
        return True


def _login(handler, config: dict) -> None:
    ip = _client_ip(handler)
    left = _locked_for(ip)
    if left:
        _bad(handler, f"尝试过于频繁，请 {left // 60 + 1} 分钟后再试", 429)
        return

    data = _body(handler)
    user = str(data.get("user") or "").strip()
    password = str(data.get("password") or "")
    state = load()

    ok = user == state["user"] and verify_password(password, state["password"])
    if not ok:
        _note_fail(ip)
        time.sleep(0.4)  # 拉长失败响应，压住脚本化爆破
        _bad(handler, "账号或密码错误", 401)
        return

    _clear_fails(ip)
    token = issue_session()
    _json(handler, 200, {"ok": True}, {
        "Set-Cookie": f"{SESSION_COOKIE}={token}; Path=/; Max-Age={SESSION_TTL}; HttpOnly; SameSite=Lax",
    })


def _save_site(handler) -> None:
    data = _body(handler)
    state = load()
    try:
        state["site"] = _clean_site(data.get("site") or {}, state["site"])
    except ValueError as exc:
        _bad(handler, str(exc))
        return
    save(state)
    _json(handler, 200, {"ok": True, "data": {"site": state["site"]}})


def _save_api(handler, config: dict) -> None:
    data = _body(handler)
    base_url = str(data.get("base_url") or "").strip().rstrip("/")
    if base_url and not URL_RE.match(base_url):
        _bad(handler, "接口地址必须是 http(s) 地址")
        return

    ttl_raw = data.get("cache_ttl", config.get("cache_ttl", 60))
    try:
        ttl = int(ttl_raw)
    except (TypeError, ValueError):
        ttl = 0
    if ttl < 1 or ttl > 86400:
        _bad(handler, "缓存时间需在 1 到 86400 秒之间")
        return

    stored: dict = {}
    if CONFIG_PATH.exists():
        try:
            existing = json.loads(CONFIG_PATH.read_text(encoding="utf-8-sig"))
            if isinstance(existing, dict):
                stored = existing
        except (OSError, ValueError):
            stored = {}

    if base_url:
        stored["base_url"] = base_url
        config["base_url"] = base_url
    stored["cache_ttl"] = ttl
    config["cache_ttl"] = ttl

    # 访问节流参数
    guard_same_origin = bool(data.get("guard_same_origin", config.get("guard_same_origin", True)))
    trust_proxy = bool(data.get("trust_proxy", config.get("trust_proxy", False)))
    try:
        rate_limit = int(data.get("rate_limit", config.get("rate_limit", 60)))
        rate_window = int(data.get("rate_window", config.get("rate_window", 60)))
        deep_limit = int(data.get("deep_limit", config.get("deep_limit", 600)))
    except (TypeError, ValueError):
        _bad(handler, "限速与分页参数需为整数")
        return
    if not 1 <= rate_limit <= 100000:
        _bad(handler, "限速次数需在 1 到 100000 之间")
        return
    if not 1 <= rate_window <= 3600:
        _bad(handler, "限速窗口需在 1 到 3600 秒之间")
        return
    if not 0 <= deep_limit <= 1000000:
        _bad(handler, "分页上限需在 0 到 1000000 之间，0 表示不限制")
        return
    stored["guard_same_origin"] = guard_same_origin
    stored["trust_proxy"] = trust_proxy
    stored["rate_limit"] = rate_limit
    stored["rate_window"] = rate_window
    stored["deep_limit"] = deep_limit
    config["guard_same_origin"] = guard_same_origin
    config["trust_proxy"] = trust_proxy
    config["rate_limit"] = rate_limit
    config["rate_window"] = rate_window
    config["deep_limit"] = deep_limit

    if data.get("clear_key"):
        stored["api_key"] = ""
        config["api_key"] = ""
    else:
        new_key = str(data.get("api_key") or "").strip()
        if new_key:
            stored["api_key"] = new_key
            config["api_key"] = new_key
            stored["mock"] = False
            config["mock"] = False

    try:
        CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
        CONFIG_PATH.write_text(json.dumps(stored, ensure_ascii=False, indent=2), encoding="utf-8")
        os.chmod(CONFIG_PATH, 0o600)
    except OSError:
        _bad(handler, "配置写入失败，请检查目录权限", 500)
        return

    config["_clear_cache"] = True
    _json(handler, 200, {"ok": True, "data": {
        "base_url": config.get("base_url", ""),
        "cache_ttl": config.get("cache_ttl", 60),
        "has_key": bool(config.get("api_key")),
        "key_hint": _mask_key(str(config.get("api_key") or "")),
        "mock": bool(config.get("mock")),
        "guard_same_origin": bool(config.get("guard_same_origin", True)),
        "trust_proxy": bool(config.get("trust_proxy", False)),
        "rate_limit": config.get("rate_limit", 60),
        "rate_window": config.get("rate_window", 60),
        "deep_limit": config.get("deep_limit", 600),
    }})


def _save_ann(handler) -> None:
    data = _body(handler)
    state = load()
    raw = data.get("announcements")
    if not isinstance(raw, list):
        _bad(handler, "公告数据格式不对")
        return
    if len(raw) > 20:
        _bad(handler, "公告最多保留 20 条")
        return
    items = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        ann = _clean_ann(item)
        if not ann["title"] and not ann["body"]:
            continue
        items.append(ann)
    state["announcements"] = items
    save(state)
    _json(handler, 200, {"ok": True, "data": {"announcements": items}})


_IMG_MAGIC = (
    (b"\x89PNG\r\n\x1a\n", "png", ".png"),
    (b"\xff\xd8\xff", "jpeg", ".jpg"),
    (b"GIF87a", "gif", ".gif"),
    (b"GIF89a", "gif", ".gif"),
)


def _sniff_image(blob: bytes) -> tuple[str, str]:
    """按文件头判定真实格式，不信任前端声明的 MIME。"""
    for magic, mine, ext in _IMG_MAGIC:
        if blob.startswith(magic):
            return mine, ext
    if len(blob) > 12 and blob[:4] == b"RIFF" and blob[8:12] == b"WEBP":
        return "webp", ".webp"
    return "", ""


def _save_logo(handler) -> None:
    """后台直接上传 Logo 图片：接收 dataURL，落到 web/assets/logo/ 并写进 site.logo。"""
    data = _body(handler, LOGO_MAX_BYTES * 2)
    raw = str(data.get("data") or "")
    if not raw:
        _bad(handler, "没有收到图片数据")
        return
    if not raw.startswith("data:image/"):
        _bad(handler, "请上传图片文件（PNG / JPG / WEBP / GIF）")
        return
    _, _, b64 = raw.partition(",")
    try:
        blob = base64.b64decode(b64, validate=False)
    except (ValueError, TypeError):
        _bad(handler, "图片数据解析失败")
        return
    if not blob:
        _bad(handler, "图片内容为空")
        return
    if len(blob) > LOGO_MAX_BYTES:
        _bad(handler, "图片不能超过 512KB，请压缩后再传")
        return
    _, ext = _sniff_image(blob)
    if not ext:
        _bad(handler, "只支持 PNG / JPG / WEBP / GIF 格式")
        return

    name = "logo-" + hashlib.sha1(blob).hexdigest()[:12] + ext
    try:
        LOGO_DIR.mkdir(parents=True, exist_ok=True)
        (LOGO_DIR / name).write_bytes(blob)
        os.chmod(LOGO_DIR / name, 0o644)
    except OSError:
        _bad(handler, "图片写入失败，请检查 web/assets 目录权限", 500)
        return

    # 同一时间只留一张，旧图清掉，避免越传越多占满目录
    for old in LOGO_DIR.glob("logo-*"):
        if old.name != name and old.is_file():
            try:
                old.unlink()
            except OSError:
                pass

    url = "/assets/logo/" + name
    state = load()
    state["site"]["logo"] = url
    save(state)
    _json(handler, 200, {"ok": True, "data": {"logo": url, "size": len(blob)}})


def _change_password(handler) -> None:
    data = _body(handler)
    old = str(data.get("old_password") or "")
    new = str(data.get("new_password") or "")
    state = load()
    if not verify_password(old, state["password"]):
        _bad(handler, "当前密码不正确", 403)
        return
    if len(new) < 8:
        _bad(handler, "新密码至少 8 位")
        return
    if new == old:
        _bad(handler, "新密码不能与当前密码相同")
        return
    state["password"] = hash_password(new)
    save(state)
    # 改完密码让其它会话失效，只保留当前这条
    keep = _cookie_token(handler.headers)
    for token in list(_sessions):
        if token != keep:
            _sessions.pop(token, None)
    _json(handler, 200, {"ok": True})
