"""战绩数据通道：QQ / 微信扫码登录 + 官方数据接口。

整个模块只依赖 Python 标准库，不连接任何第三方服务，也不需要任何密钥：
用户用自己的手机 QQ 或微信扫一次码，服务端换到 openid / access_token，再用它读取
段位、资产与最近对局。

QQ 链路：
    xlogin            -> 拿 pt_login_sig
    ptqrshow          -> 二维码图片 + qrsig
    ptqrlogin         -> 轮询扫码状态（66 待扫 / 67 已扫 / 0 成功 / 65 过期）
    oauth2.0/authorize-> 用扫码后的 cookie 换授权 code
    qcCodeToOpenId    -> 用 code 换 openid + access_token

微信链路：
    connect/qrconnect -> 官方登录页签发的二维码（uuid）
    connect/l/qrconnect -> 轮询扫码状态（408 待扫 / 404 已扫 / 405 成功 / 402 过期）
    codeToOpenId      -> 用 code 换 openid + access_token

两条链路最后都落到同一个数据接口：
    /ide/             -> 角色、资产、最近对局（cookie 里的 acctype 区分 qc / wx）

凭证只在服务端内存里保存，浏览器拿到的是一条随机会话号。
"""

from __future__ import annotations

import base64
import http.client
import json
import random
import re
import ssl
import threading
import time
import urllib.parse

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")

APPID = "101491592"          # 三角洲行动在 QQ 互联 / 微信登录的应用 id
LOGIN_APPID = "716027609"    # QQ 登录页 appid
DAID = "383"
LOGIN_JUMP = "https://graph.qq.com/oauth2.0/login_jump"
REDIRECT_URI = ("https://milo.qq.com/comm-htdocs/login/qc_redirect.html"
                "?parent_domain=https://df.qq.com&isMiloSDK=1&isPc=1")

WX_APPID = "wxfa0c35392d06b82f"      # 官方登录页使用的微信应用 id
WX_ORIGINAL_URL = "https://df.qq.com/cp/record202410ver/"
WX_REDIRECT = ("https://iu.qq.com/comm-htdocs/login/milosdk/wx_pc_redirect.html"
               "?appid=" + WX_APPID + "&sServiceType=undefined"
               "&originalUrl=https%3A%2F%2Fdf.qq.com%2Fcp%2Frecord202410ver%2F"
               "&oriOrigin=https%3A%2F%2Fdf.qq.com")

PTUI_CB = re.compile(r"ptuiCB\s*\(\s*'(.*?)'\s*,\s*'(.*?)'\s*,\s*'(.*?)'\s*,\s*'(.*?)'\s*,\s*'(.*?)'\s*,\s*'(.*?)'\s*\)")
CODE_IN_URL = re.compile(r"[?&]code=([^&]+)")
JSONP = re.compile(r"\((\{.*?\})\)", re.S)
WX_QR_PATH = re.compile(r"/connect/qrcode/([A-Za-z0-9_\-]{8,})")
WX_ERRCODE = re.compile(r"wx_errcode=(\d+)")
WX_CODE = re.compile(r"wx_code='([^']*)'")

_SSL = ssl._create_unverified_context()
_TIMEOUT = 20


class LoginError(Exception):
    """登录链路上的可预期失败，文案直接面向用户。"""


def hash33(key: str) -> int:
    """QQ 扫码 token 算法（ptqrtoken / g_tk 同源）。"""
    h = 0
    for ch in key:
        h += (h << 5) + ord(ch)
        h &= 0xFFFFFFFF
    return h & 0x7FFFFFFF


def gtk(skey: str) -> int:
    h = 5381
    for ch in skey:
        h += (h << 5) + ord(ch)
    return h & 0x7FFFFFFF


def _http(method: str, url: str, *, headers: dict | None = None,
          body: bytes | None = None, cookies: dict | None = None) -> tuple[int, dict, bytes]:
    """发一次请求，返回 (状态码, 响应头, 响应体)。

    不自动跟随跳转（授权 code 就在 302 的 Location 里）；
    响应体按块读，连接被提前掐断时保留已读部分，避免整段丢失。
    """
    parsed = urllib.parse.urlsplit(url)
    path = parsed.path or "/"
    if parsed.query:
        path += "?" + parsed.query

    head = {
        "User-Agent": UA,
        "Accept": "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9",
        "Referer": "https://df.qq.com/",
        "Connection": "close",
    }
    if headers:
        head.update(headers)
    if cookies:
        head["Cookie"] = "; ".join(f"{k}={v}" for k, v in cookies.items() if v)

    conn = http.client.HTTPSConnection(parsed.hostname, timeout=_TIMEOUT, context=_SSL)
    try:
        conn.request(method, path, body=body, headers=head)
        resp = conn.getresponse()
        chunks = []
        while True:
            try:
                piece = resp.read(65536)
            except http.client.IncompleteRead as exc:
                if exc.partial:
                    chunks.append(exc.partial)
                break
            if not piece:
                break
            chunks.append(piece)
        merged: dict[str, str] = {}
        for key, value in resp.getheaders():
            if key in merged:
                merged[key] = merged[key] + "\n" + value
            else:
                merged[key] = value
        return resp.status, merged, b"".join(chunks)
    finally:
        try:
            conn.close()
        except Exception:
            pass


def _pick_cookies(headers: dict) -> dict:
    """从响应头里收 name=value，忽略 Path/Domain 等属性。"""
    jar: dict[str, str] = {}
    raw = headers.get("Set-Cookie") or ""
    for item in raw.split("\n"):
        first = item.split(";")[0].strip()
        if "=" in first:
            name, value = first.split("=", 1)
            if name and value:
                jar[name.strip()] = value.strip()
    return jar


class QqSession:
    """一次扫码会话：从生成二维码到换取 openid / access_token。"""

    acctype = "qc"
    platform = "qq"

    def __init__(self) -> None:
        self.cookies: dict[str, str] = {}
        self.qrsig = ""
        self.login_sig = ""
        self.openid = ""
        self.access_token = ""
        self.expire = 0

    # ---------------------------------------------------------------- 二维码
    def start(self) -> dict:
        query = urllib.parse.urlencode({
            "appid": LOGIN_APPID, "daid": DAID, "style": "33",
            "login_text": "登录", "hide_title_bar": "1", "hide_border": "1",
            "target": "self", "s_url": LOGIN_JUMP, "pt_3rd_aid": APPID,
            "pt_feedback_link": "https://support.qq.com/products/77942"
                                "?customInfo=milo.qq.com.appid" + APPID,
            "theme": "2", "verify_theme": "",
        }, quote_via=urllib.parse.quote)
        status, headers, _ = _http("GET", "https://xui.ptlogin2.qq.com/cgi-bin/xlogin?" + query)
        if status != 200:
            raise LoginError("登录服务暂时不可用，请稍后重试")
        self.cookies.update(_pick_cookies(headers))

        query = urllib.parse.urlencode({
            "appid": LOGIN_APPID, "e": "2", "l": "M", "s": "3", "d": "72", "v": "4",
            "t": f"{random.random():.16f}", "daid": DAID, "pt_3rd_aid": APPID,
            "u1": LOGIN_JUMP,
        })
        status, headers, body = _http(
            "GET", "https://xui.ptlogin2.qq.com/ssl/ptqrshow?" + query,
            headers={"Referer": "https://xui.ptlogin2.qq.com/"}, cookies=self.cookies)
        if status != 200 or not body.startswith(b"\x89PNG"):
            raise LoginError("二维码获取失败，请重试")
        self.cookies.update(_pick_cookies(headers))
        self.qrsig = self.cookies.get("qrsig", "")
        self.login_sig = self.cookies.get("pt_login_sig", "")
        if not self.qrsig:
            raise LoginError("二维码获取失败，请重试")
        return {
            "qr_image": "data:image/png;base64," + base64.b64encode(body).decode("ascii"),
            "expire": int(time.time() * 1000) + 120000,
        }

    # ---------------------------------------------------------------- 轮询
    def poll(self) -> dict:
        """返回 {state, msg, url}；state 取值 pending / scanned / done / expired。"""
        query = urllib.parse.urlencode({
            "u1": LOGIN_JUMP,
            "ptqrtoken": str(hash33(self.qrsig)),
            "ptredirect": "0", "h": "1", "t": "1", "g": "1", "from_ui": "1",
            "ptlang": "2052", "action": f"0-0-{int(time.time() * 1000)}",
            "js_ver": "25040111", "js_type": "1",
            "login_sig": self.login_sig,
            "pt_uistyle": "40", "aid": LOGIN_APPID, "daid": DAID,
            "pt_3rd_aid": APPID,
            "o1vId": "378b06c889d9113b39e814ca627809e3",
            "pt_js_version": "530c3f68",
        })
        status, headers, body = _http(
            "GET", "https://ssl.ptlogin2.qq.com/ptqrlogin?" + query,
            headers={"Referer": "https://xui.ptlogin2.qq.com/"}, cookies=self.cookies)
        if status != 200 or not body:
            raise LoginError("登录状态查询失败，请稍后重试")
        self.cookies.update(_pick_cookies(headers))
        text = body.decode("utf-8", "ignore")
        match = PTUI_CB.search(text)
        if not match:
            raise LoginError("登录状态解析失败，请重新获取二维码")
        code, _ret, jump, _style, message = match.group(1), match.group(2), match.group(3), match.group(4), match.group(5)
        if code == "65":
            return {"state": "expired", "msg": "二维码已过期，请重新获取"}
        if code == "66":
            return {"state": "pending", "msg": message or "等待扫码"}
        if code == "67":
            return {"state": "scanned", "msg": "已扫码，请在手机上确认登录"}
        if code == "0":
            return {"state": "done", "msg": "登录成功", "url": jump}
        return {"state": "pending", "msg": message or "等待扫码"}

    # ---------------------------------------------------------------- 换凭证
    def finish(self, state: dict) -> dict:
        jump_url = str((state or {}).get("url") or "")
        if not jump_url.startswith("https://"):
            raise LoginError("登录跳转地址异常，请重新扫码")

        status, headers, _ = _http("GET", jump_url, cookies=self.cookies)
        self.cookies.update(_pick_cookies(headers))

        skey = self.cookies.get("p_skey") or self.cookies.get("skey") or ""
        form = {
            "response_type": "code",
            "client_id": APPID,
            "redirect_uri": REDIRECT_URI,
            "scope": "",
            "state": "STATE",
            "switch": "",
            "form_plogin": "1",
            "src": "1",
            "update_auth": "1",
            "openapi": "1010",
            "g_tk": str(gtk(skey)),
            "auth_time": str(int(time.time())),
            "ui": "979D48F3-6CE2-4E95-A789-3BD3187648B6",
        }
        status, headers, _ = _http(
            "POST", "https://graph.qq.com/oauth2.0/authorize",
            headers={"Content-Type": "application/x-www-form-urlencoded",
                     "Referer": "https://xui.ptlogin2.qq.com/"},
            body=urllib.parse.urlencode(form).encode(), cookies=self.cookies)
        location = headers.get("Location") or ""
        found = CODE_IN_URL.search(location)
        if not found:
            raise LoginError("授权失败，请重新扫码登录")
        code = found.group(1)

        status, headers, _ = _http("GET", location, cookies=self.cookies)
        self.cookies.update(_pick_cookies(headers))

        query = urllib.parse.urlencode({
            "a": "qcCodeToOpenId", "qc_code": code, "appid": APPID,
            "redirect_uri": "https://milo.qq.com/comm-htdocs/login/qc_redirect.html",
            "callback": "coolxitech", "_": str(int(time.time() * 1000)),
        })
        status, headers, body = _http(
            "GET", "https://ams.game.qq.com/ams/userLoginSvr?" + query,
            headers={"Referer": "https://df.qq.com/"}, cookies=self.cookies)
        text = body.decode("utf-8", "ignore")
        found = JSONP.search(text)
        if not found:
            raise LoginError("账号凭证获取失败，请重新扫码登录")
        try:
            data = json.loads(found.group(1))
        except json.JSONDecodeError:
            raise LoginError("账号凭证解析失败，请重新扫码登录")
        if str(data.get("iRet", "")) != "0" or not data.get("access_token"):
            raise LoginError("账号凭证获取失败，请重新扫码登录")

        self.openid = str(data.get("openid") or "")
        self.access_token = str(data.get("access_token") or "")
        try:
            self.expire = int(time.time() * 1000) + int(data.get("expires_in") or 7200) * 1000
        except (TypeError, ValueError):
            self.expire = int(time.time() * 1000) + 7200 * 1000
        return {"openid": self.openid, "expire": self.expire}


class WxSession:
    """微信扫码会话。

    二维码由官方登录页的 qrconnect 入口签发，扫的也是官方登录码，
    所以不需要自备开放平台应用，同样不需要任何密钥。
    """

    acctype = "wx"
    platform = "wx"

    def __init__(self) -> None:
        self.uuid = ""
        self.openid = ""
        self.access_token = ""
        self.expire = 0

    # ---------------------------------------------------------------- 二维码
    def start(self) -> dict:
        query = urllib.parse.urlencode({
            "appid": WX_APPID, "scope": "snsapi_login",
            "redirect_uri": WX_REDIRECT, "state": "1",
            "login_type": "jssdk", "self_redirect": "true",
            "ts": str(int(time.time() * 1000000)), "style": "black",
        }, quote_via=urllib.parse.quote)
        status, _headers, body = _http(
            "GET", "https://open.weixin.qq.com/connect/qrconnect?" + query,
            headers={"Referer": "https://df.qq.com/"})
        if status != 200 or not body:
            raise LoginError("微信二维码获取失败，请重试")
        found = WX_QR_PATH.search(body.decode("utf-8", "ignore"))
        if not found:
            raise LoginError("微信二维码获取失败，请重试")
        self.uuid = found.group(1)

        status, _headers, img = _http(
            "GET", "https://open.weixin.qq.com/connect/qrcode/" + self.uuid,
            headers={"Referer": "https://open.weixin.qq.com/"})
        if status != 200 or not img:
            raise LoginError("微信二维码获取失败，请重试")
        if img.startswith(b"\x89PNG"):
            mime = "image/png"
        elif img.startswith(b"\xff\xd8"):
            mime = "image/jpeg"
        elif img.startswith(b"GIF8"):
            mime = "image/gif"
        else:
            raise LoginError("微信二维码获取失败，请重试")
        return {
            "qr_image": "data:" + mime + ";base64," + base64.b64encode(img).decode("ascii"),
            "expire": int(time.time() * 1000) + 120000,
        }

    # ---------------------------------------------------------------- 轮询
    def poll(self) -> dict:
        """返回 {state, msg, code}；state 取值 pending / scanned / done / expired。"""
        if not self.uuid:
            raise LoginError("二维码已失效，请重新获取")
        query = urllib.parse.urlencode({"uuid": self.uuid})
        status, _headers, body = _http(
            "GET", "https://lp.open.weixin.qq.com/connect/l/qrconnect?" + query,
            headers={"Referer": "https://open.weixin.qq.com/"})
        text = body.decode("utf-8", "ignore")
        code_match = WX_ERRCODE.search(text)
        if status != 200 or not code_match:
            raise LoginError("登录状态查询失败，请稍后重试")
        errcode = int(code_match.group(1))
        wx_code = (WX_CODE.search(text).group(1) if WX_CODE.search(text) else "")
        if errcode == 408:
            return {"state": "pending", "msg": "等待扫码"}
        if errcode == 404:
            return {"state": "scanned", "msg": "已扫码，请在手机上确认登录"}
        if errcode == 405 and wx_code:
            return {"state": "done", "msg": "登录成功", "code": wx_code}
        if errcode == 402:
            return {"state": "expired", "msg": "二维码已过期，请重新获取"}
        if errcode == 403:
            return {"state": "expired", "msg": "扫码已取消，请重新获取"}
        return {"state": "pending", "msg": "等待扫码"}

    # ---------------------------------------------------------------- 换凭证
    def finish(self, state: dict) -> dict:
        wx_code = str((state or {}).get("code") or "")
        if not wx_code:
            raise LoginError("授权失败，请重新扫码登录")
        query = urllib.parse.urlencode({
            "callback": "", "appid": WX_APPID, "wxcode": wx_code,
            "originalUrl": WX_ORIGINAL_URL, "wxcodedomain": "iu.qq.com",
            "acctype": "wx", "sServiceType": "undefined",
            "_": str(int(time.time() * 1000000)),
        })
        status, _headers, body = _http(
            "GET", "https://apps.game.qq.com/ams/ame/codeToOpenId.php?" + query,
            headers={"Referer": "https://df.qq.com/"})
        if status != 200 or not body:
            raise LoginError("账号凭证获取失败，请重新扫码登录")
        try:
            outer = json.loads(body.decode("utf-8", "ignore"))
        except json.JSONDecodeError:
            raise LoginError("账号凭证获取失败，请重新扫码登录")
        if str(outer.get("iRet", "")) != "0":
            raise LoginError("账号凭证获取失败，请重新扫码登录")
        try:
            data = json.loads(outer.get("sMsg") or "{}")
        except json.JSONDecodeError:
            raise LoginError("账号凭证解析失败，请重新扫码登录")
        self.openid = str(data.get("openid") or "")
        self.access_token = str(data.get("access_token") or "")
        if not self.openid or not self.access_token:
            raise LoginError("账号凭证获取失败，请重新扫码登录")
        try:
            self.expire = int(time.time() * 1000) + int(data.get("expires_in") or 7200) * 1000
        except (TypeError, ValueError):
            self.expire = int(time.time() * 1000) + 7200 * 1000
        return {"openid": self.openid, "expire": self.expire}


def ide(form: dict, openid: str, access_token: str, acctype: str = "qc") -> dict:
    """调用官方数据接口，返回解析后的完整响应（ret / jData）。"""
    body = urllib.parse.urlencode(form).encode()
    cookies = {
        "openid": openid,
        "access_token": access_token,
        "acctype": acctype,
        "appid": APPID,
    }
    status, _headers, raw = _http(
        "POST", "https://comm.ams.game.qq.com/ide/",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        body=body, cookies=cookies)
    if status != 200 or not raw:
        raise LoginError("数据服务暂时不可用，请稍后重试")
    try:
        payload = json.loads(raw.decode("utf-8", "ignore"))
    except json.JSONDecodeError:
        raise LoginError("数据服务返回异常，请稍后重试")
    ret = payload.get("ret")
    if ret not in (0, "0"):
        msg = (payload.get("sMsg") or "").strip()
        if ret in (101, 100, -1) or "登录" in msg:
            raise LoginError("登录状态已失效，请重新授权")
        raise LoginError("数据读取失败，请稍后重试")
    return payload


# ---------------------------------------------------------------- 字段适配
def _num(value) -> float | int:
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, (int, float)):
        return value
    if isinstance(value, str):
        text = value.strip().replace(",", "").replace("%", "")
        try:
            return float(text) if "." in text else int(text)
        except ValueError:
            return 0
    return 0


def _first(data: dict, *keys, default=0):
    for key in keys:
        if key in data and data[key] not in (None, ""):
            return data[key]
    return default


def _text(value) -> str:
    text = str(value or "")
    if "%" in text:
        try:
            text = urllib.parse.unquote(text)
        except Exception:
            pass
    return text


ROLE_ICON_HOSTS = ("thirdqq.qlogo.cn", "q.qlogo.cn", "thirdwx.qlogo.cn")


def build_role(info: dict) -> dict:
    """角色条：名字、头像、等级、资产。

    官方把资料拆在 userData（名称/头像）与 roleInfo（等级/货币/财产）里，
    资产口径：propcapital 是财产资本（含现金），hafcoinnum 是哈弗币现金。
    """
    jdata = info.get("jData") or {}
    user = jdata.get("userData") or {}
    role = jdata.get("roleInfo") or {}

    name = _text(_first(role, "charac_name", "characName",
                        default=_first(user, "charac_name", "characName", default="未知角色")))
    icon = _text(_first(user, "picurl", "picUrl",
                        default=_first(role, "picurl", default="")))
    level = _num(_first(role, "level", default=_first(user, "level", default=0)))
    coin = _num(_first(role, "hafcoinnum", "hafcoin", default=0))
    triangle = _num(_first(role, "trianglecoinnum", default=0))
    capital = _num(_first(role, "propcapital", default=0))
    if not capital:
        capital = coin + triangle
    fixed = max(0, capital - coin)
    uid = str(_first(role, "uid", "openid", default=""))
    return {
        "code": 0, "message": "成功",
        "data": {"data": {
            "name": name, "game_open_id": uid, "icon": icon, "level": int(level),
            "payload": {
                "openid": "", "icon": icon,
                "noncurrentAsset": fixed, "currentAsset": coin,
                "totalPrice": capital, "hafcoinnum": coin,
            },
        }},
    }


def build_report(info: dict) -> dict:
    """段位与赛季汇总。

    官方 careerData 的键名有历史拼写（soltotalfght、solttotalescape、solescaperatio），
    这里按实际返回的拼写取，同时保留常见变体兜底。
    """
    jdata = info.get("jData") or {}
    career = jdata.get("careerData") or {}
    role = jdata.get("roleInfo") or {}

    total = _num(_first(career, "soltotalfght", "solTotalFight", "solTotal", default=0))
    escape = _num(_first(career, "solttotalescape", "solTotalEscape", default=0))
    kill = _num(_first(career, "soltotalkill", "solTotalKill", default=0))
    duration = _num(_first(career, "solduration", "solDuration", default=0))
    ratio = _first(career, "solescaperatio", "solEscaperatio", default="")
    if isinstance(ratio, str) and "%" in ratio:
        ratio = _num(ratio) / 100
    else:
        ratio = _num(ratio)
        if ratio > 1:
            ratio = ratio / 100
    if not escape and total and ratio:
        escape = int(round(total * ratio))
    kd = kill / max(1, total - escape)
    stats = {
        "rankpoint": _num(_first(career, "rankpoint", "rankPoint", default=0)),
        "solEscaperatio": ratio,
        "solKdratio": round(kd, 2),
        "solTotal": total,
        "solTotalFight": total,
        "solDuration": duration,
        "solTotalKill": kill,
        "solTotalEscape": escape,
        "solCarryTeamMateassets": 0,
        "tdmRankpoint": _num(_first(career, "tdmrankpoint", "tdmRankPoint", default=0)),
        "tdmTotalFight": _num(_first(career, "tdmtotalfight", "tdmTotalFight", default=0)),
        "tdmTotalKill": _num(_first(career, "tdmtotalkill", "tdmTotalKill", default=0)),
        "avgKillPerMinute": _num(_first(career, "avgkillperminute", default=0)) / 100,
    }
    sol = {
        "total_bring_mandelbrick": _num(_first(role, "solmandelbricknum", default=0)),
        "profit_loss_ratio": None,
    }
    return {"code": 0, "message": "成功",
            "data": {"data": {"payload": {"stats": stats, "sol": sol}}}}


def _record_items(resp: dict) -> list:
    """战绩分页接口把列表放在 jData.data（数组）或 jData.data.data 下。"""
    data = (resp.get("jData") or {}).get("data")
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        inner = data.get("data")
        if isinstance(inner, list):
            return inner
        for key in ("solDetail", "solList", "list"):
            if isinstance(data.get(key), list):
                return data[key]
            if isinstance(inner, dict) and isinstance(inner.get(key), list):
                return inner[key]
    return []


def build_record(resp: dict, size: int) -> dict:
    """把战绩分页数据整成页面结构。

    官方字段：MapId / EscapeFailReason / FinalPrice / flowCalGainedPrice /
    dtEventTime / ArmedForceId / DurationS / KillCount / KillAICount。
    EscapeFailReason 为 0 或缺失表示撤离成功。
    """
    rows = []
    for index, item in enumerate(_record_items(resp)[:max(1, size)]):
        if not isinstance(item, dict):
            continue
        map_id = _num(_first(item, "MapId", "mapId", "map_id", default=0))
        fail_reason = _num(_first(item, "EscapeFailReason", "escapeFailReason", default=0))
        gain = _num(_first(item, "FinalPrice", "gainedPrice", "gained_price", default=0))
        profit = _num(_first(item, "flowCalGainedPrice", "ProfitLoss", "profitLoss", default=0))
        kill = _num(_first(item, "KillCount", "killCnt", default=0))
        duration = _num(_first(item, "DurationS", "gameTime", default=0))
        operator = _num(_first(item, "ArmedForceId", "armedForceId", default=0))
        event_time = str(_first(item, "dtEventTime", "event_time", default=""))
        escaped = 0 if fail_reason else 1
        rows.append({
            "room_id": f"{map_id}-{event_time}-{index}",
            "map_id": map_id,
            "event_time": event_time,
            "raw_record": {
                "dtEventTime": event_time,
                "mapId": map_id,
                "killCnt": kill,
                "gainedPrice": gain,
                "ProfitLoss": profit,
                "armedForceId": operator,
                "gameTime": duration,
                "collections": [],
                "escape": escaped,
            },
        })
    return {"code": 0, "message": "成功", "data": {"data": {"list": rows}}}


OPERATOR_NAMES = {
    30009: "乌鲁鲁", 10010: "威龙", 10011: "无名", 30010: "深蓝",
    30008: "牧羊人", 10012: "疾风", 10007: "红狼",
    20004: "蛊", 20003: "蜂医", 40005: "露娜", 40010: "骇爪",
}


def fetch_operators() -> dict:
    """干员对照表：编号 -> 名称，游戏内编号固定，不需要联网。"""
    rows = [{"id": key, "name": name} for key, name in OPERATOR_NAMES.items()]
    return {"code": 0, "message": "成功", "data": {"list": rows}}


class SessionStore:
    """扫码会话表：token -> QqSession，带过期清理。"""

    TTL = 7200

    def __init__(self) -> None:
        self._data: dict[str, tuple[float, QqSession]] = {}
        self._lock = threading.Lock()

    def create(self, platform: str = "qq") -> tuple[str, QqSession | WxSession]:
        token = "qr" + base64.urlsafe_b64encode(random.getrandbits(192).to_bytes(24, "big")).decode().strip("=")
        session = WxSession() if platform == "wx" else QqSession()
        with self._lock:
            now = time.time()
            for key, (ts, _s) in list(self._data.items()):
                if now - ts > self.TTL:
                    self._data.pop(key, None)
            self._data[token] = (now, session)
        return token, session

    def get(self, token: str) -> QqSession | WxSession | None:
        with self._lock:
            hit = self._data.get(token)
            if not hit:
                return None
            if time.time() - hit[0] > self.TTL:
                self._data.pop(token, None)
                return None
            return hit[1]
