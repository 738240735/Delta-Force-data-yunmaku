/* 后台管理 · 交互 */
(function () {
  "use strict";

  var state = {
    site: {},
    announcements: [],
    api: {},
    user: "admin",
    passwordDefault: false
  };
  var panel = "site";

  var PANELS = [
    { key: "site", label: "站点信息", group: "站点", icon: "M4 6h16M4 12h10M4 18h7" },
    { key: "ann", label: "公告", group: "站点", icon: "M5 4h9l5 5v11H5zM14 4v5h5" },
    { key: "api", label: "接口与密钥", group: "系统", icon: "M4 9h16M4 15h16M9 4v16" },
    { key: "security", label: "安全", group: "系统", icon: "M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" }
  ];

  var SITE_FIELDS = [
    { key: "name", label: "站点名称", hint: "侧栏品牌与页面标题的后备值" },
    { key: "subtitle", label: "站点副标题", hint: "品牌名旁边的一行小字" },
    { key: "title", label: "浏览器标题", hint: "搜索与分享卡片显示的名字" },
    { key: "description", label: "页面描述", hint: "meta description，建议 60–150 字" },
    { key: "footer_text", label: "页脚文字" },
    { key: "footer_url", label: "页脚链接", hint: "http(s) 地址" },
    { key: "footer_url_text", label: "链接显示文字" }
  ];

  /* ---------------------------------------------------------------- 工具 */
  function $(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var toastTimer = 0;
  function toast(text, isError) {
    var el = $("toast");
    if (!el) return;
    el.textContent = text;
    el.className = "toast" + (isError ? " err" : "");
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.hidden = true;
    }, 2600);
  }

  function setStatus(text, kind) {
    var el = $("save-state");
    if (!el) return;
    el.textContent = text || "";
    el.className = "save-state" + (kind ? " " + kind : "");
  }

  function api(path, options) {
    options = options || {};
    var init = {
      method: options.method || "GET",
      credentials: "same-origin",
      headers: {}
    };
    if (options.body) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    return fetch(path, init).then(function (res) {
      return res.json().catch(function () {
        return {};
      }).then(function (data) {
        if (res.status === 401 && path.indexOf("login") < 0) {
          showLogin();
          throw new Error(data.message || "请先登录");
        }
        if (!res.ok || (data && data.code >= 400)) {
          throw new Error((data && data.message) || "请求失败");
        }
        return data || {};
      });
    });
  }

  function toLocalValue(ts) {
    if (!ts) return "";
    var d = new Date(ts * 1000);
    var pad = function (n) {
      return (n < 10 ? "0" : "") + n;
    };
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function fromLocalValue(value) {
    if (!value) return 0;
    var ms = new Date(value).getTime();
    return isNaN(ms) ? 0 : Math.floor(ms / 1000);
  }

  /* ---------------------------------------------------------------- 视图切换 */
  function showLogin() {
    $("login-view").hidden = false;
    $("app-view").hidden = true;
  }

  function showApp() {
    $("login-view").hidden = true;
    $("app-view").hidden = false;
  }

  var MARK_FALLBACK = {};

  function applyMark(id, url) {
    var el = $(id);
    if (!el) return;
    if (!(id in MARK_FALLBACK)) MARK_FALLBACK[id] = el.innerHTML;
    var img = el.querySelector("img");
    if (url) {
      el.classList.add("has-img");
      if (img) img.src = url;
      else el.innerHTML = '<img src="' + esc(url) + '" alt="">';
    } else if (img) {
      el.classList.remove("has-img");
      el.innerHTML = MARK_FALLBACK[id];
    }
  }

  function applySiteChrome() {
    var name = state.site.name || "三角洲数据";
    var title = state.site.title || name;
    $("side-name").textContent = name;
    $("login-title").textContent = name;
    document.title = "后台管理 · " + title;
    applyMark("side-mark", state.site.logo || "");
    applyMark("login-mark", state.site.logo || "");
    var icon = document.querySelector('link[rel="icon"]');
    if (icon && state.site.logo) {
      icon.setAttribute("href", state.site.logo);
      icon.removeAttribute("type");
    }
  }

  function applyPasswordNote() {
    var note = $("pwd-note");
    if (!note) return;
    note.hidden = !state.passwordDefault;
  }

  /* ---------------------------------------------------------------- 登录 */
  function bindLogin() {
    $("login-form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var user = $("login-user").value.trim();
      var password = $("login-pass").value;
      var msg = $("login-msg");
      var btn = $("login-btn");
      if (!user || !password) {
        msg.textContent = "请填写账号和密码";
        msg.className = "msg";
        msg.hidden = false;
        return;
      }
      btn.disabled = true;
      api("/api/admin/login", { method: "POST", body: { user: user, password: password } })
        .then(function () {
          $("login-pass").value = "";
          msg.hidden = true;
          return loadAll();
        })
        .catch(function (err) {
          msg.textContent = err.message;
          msg.className = "msg";
          msg.hidden = false;
        })
        .then(function () {
          btn.disabled = false;
        });
    });
  }

  function bindShell() {
    $("logout-btn").addEventListener("click", function () {
      api("/api/admin/logout", { method: "POST" }).then(function () {
        showLogin();
      }).catch(function () {
        showLogin();
      });
    });
    $("reload-btn").addEventListener("click", function () {
      loadAll();
      toast("已重新读取");
    });
    $("menu-btn").addEventListener("click", function () {
      var opened = $("side").classList.toggle("open");
      $("side-scrim").hidden = !opened;
      $("side-scrim").classList.toggle("show", opened);
    });
    $("side-scrim").addEventListener("click", function () {
      $("side").classList.remove("open");
      $("side-scrim").hidden = true;
      $("side-scrim").classList.remove("show");
    });
    var pwdBtn = $("pwd-note-btn");
    if (pwdBtn) {
      pwdBtn.addEventListener("click", function () {
        panel = "security";
        document.querySelector('.nav-item[data-panel="security"]')?.classList.add("active");
        render();
      });
    }
    $("side-nav").addEventListener("click", function (ev) {
      var nav = ev.target.closest(".nav-item");
      if (nav && nav.dataset.panel) {
        panel = nav.dataset.panel;
        $("side").classList.remove("open");
        $("side-scrim").hidden = true;
        $("side-scrim").classList.remove("show");
        render();
      }
    });
  }

  /* ---------------------------------------------------------------- 数据 */
  function loadAll() {
    setStatus("");
    return api("/api/admin/settings").then(function (res) {
      var data = res.data || {};
      state.site = data.site || {};
      state.announcements = data.announcements || [];
      state.api = data.api || {};
      state.user = data.user || "admin";
      state.passwordDefault = !!data.password_default;
      showApp();
      applySiteChrome();
      applyPasswordNote();
      render();
    }).catch(function (err) {
      toast(err.message, true);
    });
  }

  /* ---------------------------------------------------------------- 渲染 */
  function render() {
    var nav = $("side-nav");
    var html = "";
    var group = "";
    PANELS.forEach(function (item) {
      if (item.group !== group) {
        group = item.group;
        html += '<div class="nav-group">' + group + "</div>";
      }
      html += '<button type="button" class="nav-item' + (panel === item.key ? " active" : "") +
        '" data-panel="' + item.key + '">' +
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + item.icon + '"/></svg>' +
        "<span>" + item.label + "</span></button>";
    });
    nav.innerHTML = html;

    var current = PANELS.filter(function (item) {
      return item.key === panel;
    })[0] || PANELS[0];
    $("panel-title").textContent = current.label;

    var box = $("panels");
    if (panel === "site") box.innerHTML = viewSite();
    else if (panel === "ann") box.innerHTML = viewAnn();
    else if (panel === "api") box.innerHTML = viewApi();
    else box.innerHTML = viewSecurity();

    bindPanel();
  }

  function logoPreview(url) {
    if (url) return '<img src="' + esc(url) + '" alt="">';
    return '<svg viewBox="0 0 64 64" width="30" height="30" fill="none" stroke="#fff" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"><path d="M32 14 53 49H11z"/><path d="M26 39h12"/></svg>';
  }

  function viewSite() {
    var rows = SITE_FIELDS.map(function (field) {
      var wide = field.key === "description";
      var value = state.site[field.key] || "";
      var hint = field.hint ? '<span class="hint">' + esc(field.hint) + "</span>" : "";
      return '<label class="field">' +
        "<span>" + field.label + "</span>" +
        (wide
          ? '<textarea data-site="' + field.key + '" rows="3">' + esc(value) + "</textarea>"
          : '<input data-site="' + field.key + '" value="' + esc(value) + '" maxlength="60">') +
        hint + "</label>";
    }).join("");

    var logo = state.site.logo || "";
    var logoCard = '<div class="card">' +
      '<div class="card-head">品牌 Logo<div class="spacer"></div>' +
      (logo ? '<span class="tag good">已设置</span>' : '<span class="tag">默认图标</span>') + "</div>" +
      '<div class="card-body">' +
      '<div class="logo-row">' +
      '<div class="logo-prev" id="logo-prev">' + logoPreview(logo) + "</div>" +
      '<div class="logo-fields">' +
      '<label class="field"><span>Logo 地址</span>' +
      '<input id="site-logo" value="' + esc(logo) + '" placeholder="留空使用默认图标，也可填 https:// 图片地址" maxlength="200">' +
      '<span class="hint">侧栏、登录页与浏览器标签都会同步更换，建议正方形图片</span></label>' +
      '<div class="logo-actions">' +
      '<button class="btn sm" type="button" id="logo-pick">上传图片</button>' +
      '<button class="btn sm ghost" type="button" id="logo-clear">恢复默认图标</button>' +
      '<button class="btn sm primary" type="button" id="logo-save">保存 Logo</button>' +
      '<input type="file" id="logo-file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>' +
      "</div>" +
      '<span class="hint">支持 PNG / JPG / WEBP / GIF，单张 512KB 以内</span>' +
      "</div></div></div></div>";

    return logoCard + '<div class="card">' +
      '<div class="card-head">站点信息</div>' +
      '<div class="card-body">' + rows + "</div>" +
      '<div class="card-foot">' +
      '<button class="btn primary" type="button" id="site-save">保存站点信息</button>' +
      '<button class="btn ghost" type="button" id="site-reload">撤销修改</button>' +
      "</div></div>";
  }

  function annRow(item, index) {
    var level = item.level || "info";
    return '<div class="ann' + (item.enabled ? "" : " off") + '" data-level="' + level +
      '" data-id="' + esc(item.id || "") + '" data-created="' + (item.created_at || 0) + '">' +
      '<div class="ann-top">' +
      '<div class="grow"><input class="ann-title" maxlength="80" placeholder="公告标题" value="' + esc(item.title) + '"></div>' +
      '<label class="switch"><input type="checkbox" class="ann-enabled"' + (item.enabled ? " checked" : "") + ">显示</label>" +
      '<button class="btn sm ghost ann-del" type="button">删除</button>' +
      "</div>" +
      '<textarea class="ann-body" rows="2" maxlength="400" placeholder="公告内容，最多 400 字">' + esc(item.body) + "</textarea>" +
      '<div class="ann-meta">' +
      "<label>级别 " +
      '<select class="ann-level">' +
      '<option value="info"' + (level === "info" ? " selected" : "") + ">通知</option>" +
      '<option value="warn"' + (level === "warn" ? " selected" : "") + ">警示</option>" +
      '<option value="success"' + (level === "success" ? " selected" : "") + ">好消息</option>" +
      "</select></label>" +
      "<label>自动到期 " +
      '<input type="datetime-local" class="ann-exp" value="' + toLocalValue(item.expires_at) + '">' +
      "</label></div></div>";
  }

  function viewAnn() {
    var list = state.announcements;
    return '<div class="card">' +
      '<div class="card-head">公告' +
      '<div class="spacer"></div>' +
      '<button class="btn sm" type="button" id="ann-add">新增公告</button></div>' +
      '<div class="card-body"><div class="ann-list" id="ann-list">' +
      (list.length ? list.map(annRow).join("") : '<div class="empty-line">还没有公告，点右上角新增一条</div>') +
      "</div></div>" +
      '<div class="card-foot">' +
      '<button class="btn primary" type="button" id="ann-save">保存公告</button>' +
      '<button class="btn ghost" type="button" id="ann-reload">撤销修改</button>' +
      "</div></div>";
  }

  function viewApi() {
    var api = state.api;
    var source = api.mock
      ? '<span class="tag mute">演示数据</span>'
      : '<span class="tag good">实时数据</span>';
    var keyTag = api.has_key
      ? '<span class="tag">已配置 ' + esc(api.key_hint) + "</span>"
      : '<span class="tag warn">未配置密钥</span>';
    var sameOrigin = api.guard_same_origin !== false;
    var trustProxy = api.trust_proxy === true;
    var rateLimit = api.rate_limit || 60;
    var rateWindow = api.rate_window || 60;
    var deepLimit = api.deep_limit === 0 ? 0 : (api.deep_limit || 600);
    var guardTag = sameOrigin
      ? '<span class="tag good">来源校验开</span>'
      : '<span class="tag warn">只做限速</span>';

    return '<div class="card">' +
      '<div class="card-head">当前状态' + '<div class="spacer"></div>' + source + keyTag + "</div>" +
      '<div class="card-body">' +
      '<label class="field"><span>接口地址</span>' +
      '<input id="api-base" value="' + esc(api.base_url) + '" placeholder="https://api.example.com">' +
      '<span class="hint">不带 /v1，程序会自动拼接口路径</span></label>' +
      '<label class="field"><span>缓存时间（秒）</span>' +
      '<input id="api-ttl" type="number" min="1" max="86400" value="' + esc(api.cache_ttl || 60) + '">' +
      '<span class="hint">同一接口在该时间内复用结果，减少点数消耗</span></label>' +
      '<label class="field"><span>接口密钥</span>' +
      '<input id="api-key" type="password" autocomplete="new-password" placeholder="' +
      (api.has_key ? "留空表示不修改" : "填入密钥后切换为实时数据") + '">' +
      '<span class="hint">只保存在服务端本地，回显时只显示前后几位</span></label>' +
      '<label class="switch"><input type="checkbox" id="api-clearkey">清空已保存的密钥</label>' +
      "</div>" +
      '<div class="card-foot">' +
      '<button class="btn primary" type="button" id="api-save">保存接口配置</button>' +
      '<button class="btn" type="button" id="api-cache">清空数据缓存</button>' +
      "</div></div>" +
      '<div class="card">' +
      '<div class="card-head">访问节流' + '<div class="spacer"></div>' + guardTag + "</div>" +
      '<div class="card-body">' +
      '<label class="switch switch-block"><input type="checkbox" id="api-sameorigin"' +
      (sameOrigin ? " checked" : "") + ">校验请求来源</label>" +
      '<span class="hint guard-hint">只放行本站页面发起的请求，脚本直连、伪造来源一律拒绝</span>' +
      '<label class="switch switch-block"><input type="checkbox" id="api-trustproxy"' +
      (trustProxy ? " checked" : "") + ">信任反向代理的真实 IP</label>" +
      '<span class="hint guard-hint">站点在 nginx 之类的代理后面时打开，否则所有访客会被算成同一个 IP</span>' +
      '<label class="field"><span>窗口内请求上限</span>' +
      '<input id="api-ratelimit" type="number" min="1" max="100000" value="' + esc(rateLimit) + '">' +
      '<span class="hint">同一个 IP 在窗口内允许的请求数，超出返回 429 并短暂冷却</span></label>' +
      '<label class="field"><span>限速窗口（秒）</span>' +
      '<input id="api-ratewindow" type="number" min="1" max="3600" value="' + esc(rateWindow) + '">' +
      '<span class="hint">滑动窗口长度，默认 60 秒</span></label>' +
      '<label class="field"><span>分页上限（条）</span>' +
      '<input id="api-deeplimit" type="number" min="0" max="1000000" value="' + esc(deepLimit) + '">' +
      '<span class="hint">页码 × 每页条数超过该值直接拒绝，挡住顺页翻库；0 表示不限制</span></label>' +
      "</div>" +
      '<div class="card-foot">' +
      '<button class="btn primary" type="button" id="api-guard-save">保存节流设置</button>' +
      "</div></div>";
  }

  function viewSecurity() {
    return '<div class="card">' +
      '<div class="card-head">当前账号<div class="spacer"></div><span class="tag">' + esc(state.user) + "</span></div>" +
      '<div class="card-body">' +
      '<label class="field"><span>当前密码</span><input id="pw-old" type="password" autocomplete="current-password"></label>' +
      '<label class="field"><span>新密码</span><input id="pw-new" type="password" autocomplete="new-password" placeholder="至少 8 位"></label>' +
      '<label class="field"><span>确认新密码</span><input id="pw-repeat" type="password" autocomplete="new-password"></label>' +
      "</div>" +
      '<div class="card-foot">' +
      '<button class="btn primary" type="button" id="pw-save">修改密码</button>' +
      '<span class="hint">改完其它已登录会话会失效</span>' +
      "</div></div>" +
      '<div class="card">' +
      '<div class="card-head">登录保护</div>' +
      '<div class="card-body"><p class="hint">同一 IP 10 分钟内输错 6 次会锁定 10 分钟；会话 2 小时不用自动失效。</p></div>' +
      "</div>";
  }

  /* ---------------------------------------------------------------- 交互 */
  function collectAnn() {
    var out = [];
    document.querySelectorAll("#ann-list .ann").forEach(function (el) {
      out.push({
        id: el.dataset.id || "",
        title: el.querySelector(".ann-title").value.trim(),
        body: el.querySelector(".ann-body").value.trim(),
        level: el.querySelector(".ann-level").value,
        enabled: el.querySelector(".ann-enabled").checked,
        created_at: Number(el.dataset.created || 0),
        expires_at: fromLocalValue(el.querySelector(".ann-exp").value)
      });
    });
    return out.filter(function (item) {
      return item.title || item.body;
    });
  }

  function saveAnn() {
    var items = collectAnn();
    if (items.length > 20) {
      toast("公告最多 20 条", true);
      return;
    }
    api("/api/admin/announcements", { method: "POST", body: { announcements: items } })
      .then(function (res) {
        state.announcements = (res.data && res.data.announcements) || [];
        setStatus("已保存", "ok");
        toast("公告已保存");
        render();
      })
      .catch(function (err) {
        setStatus("保存失败", "err");
        toast(err.message, true);
      });
  }

  function bindPanel() {
    var box = $("panels");

    if (panel === "site") {
      var collectSite = function () {
        var site = {};
        box.querySelectorAll("[data-site]").forEach(function (el) {
          site[el.dataset.site] = el.value;
        });
        site.logo = ($("site-logo") && $("site-logo").value.trim()) || "";
        return site;
      };

      var saveSite = function (extra) {
        api("/api/admin/settings", { method: "POST", body: { site: collectSite() } })
          .then(function (res) {
            state.site = (res.data && res.data.site) || state.site;
            applySiteChrome();
            setStatus("已保存", "ok");
            toast((extra || "站点信息") + "已保存");
            if (extra === "Logo") render();
          })
          .catch(function (err) {
            setStatus("保存失败", "err");
            toast(err.message, true);
          });
      };

      $("site-save").addEventListener("click", function () {
        saveSite("站点信息");
      });
      $("site-reload").addEventListener("click", loadAll);

      $("logo-save").addEventListener("click", function () {
        saveSite("Logo");
      });
      $("logo-clear").addEventListener("click", function () {
        $("site-logo").value = "";
        $("logo-prev").innerHTML = logoPreview("");
        saveSite("Logo");
      });
      $("logo-pick").addEventListener("click", function () {
        $("logo-file").click();
      });
      $("logo-file").addEventListener("change", function () {
        var file = this.files && this.files[0];
        if (!file) return;
        if (file.size > 512 * 1024) {
          toast("图片不能超过 512KB，请压缩后再传", true);
          this.value = "";
          return;
        }
        var reader = new FileReader();
        reader.onload = function () {
          var dataUrl = String(reader.result || "");
          api("/api/admin/logo", { method: "POST", body: { data: dataUrl } })
            .then(function (res) {
              var url = (res.data && res.data.logo) || "";
              state.site.logo = url;
              $("site-logo").value = url;
              $("logo-prev").innerHTML = logoPreview(url);
              applySiteChrome();
              setStatus("已保存", "ok");
              toast("Logo 已更换");
              render();
            })
            .catch(function (err) {
              setStatus("保存失败", "err");
              toast(err.message, true);
            });
        };
        reader.readAsDataURL(file);
        this.value = "";
      });
      return;
    }

    if (panel === "ann") {
      $("ann-save").addEventListener("click", saveAnn);
      $("ann-reload").addEventListener("click", loadAll);
      $("ann-add").addEventListener("click", function () {
        var list = $("ann-list");
        var empty = list.querySelector(".empty-line");
        if (empty) list.innerHTML = "";
        list.insertAdjacentHTML("afterbegin", annRow({
          id: "",
          title: "",
          body: "",
          level: "info",
          enabled: true,
          created_at: Math.floor(Date.now() / 1000),
          expires_at: 0
        }));
        var first = list.querySelector(".ann-title");
        if (first) first.focus();
      });
      var list = $("ann-list");
      // 事件委托：新增的行是后插进来的，逐个绑定会漏
      list.addEventListener("click", function (ev) {
        var del = ev.target.closest(".ann-del");
        if (!del) return;
        var row = del.closest(".ann");
        if (row) row.remove();
        if (!list.querySelector(".ann")) {
          list.innerHTML = '<div class="empty-line">还没有公告，点右上角新增一条</div>';
        }
      });
      list.addEventListener("change", function (ev) {
        var el = ev.target;
        var row = el.closest(".ann");
        if (!row) return;
        if (el.classList.contains("ann-level")) row.dataset.level = el.value;
        if (el.classList.contains("ann-enabled")) row.classList.toggle("off", !el.checked);
      });
      return;
    }

    if (panel === "api") {
      function submitApi() {
        var body = {
          base_url: $("api-base").value.trim(),
          cache_ttl: Number($("api-ttl").value || 60),
          api_key: $("api-key").value.trim(),
          clear_key: $("api-clearkey").checked,
          guard_same_origin: $("api-sameorigin").checked,
          trust_proxy: $("api-trustproxy").checked,
          rate_limit: Number($("api-ratelimit").value || 60),
          rate_window: Number($("api-ratewindow").value || 60),
          deep_limit: Number($("api-deeplimit").value || 0)
        };
        api("/api/admin/api", { method: "POST", body: body })
          .then(function (res) {
            state.api = (res.data && res.data.base_url !== undefined) ? res.data : state.api;
            setStatus("已保存", "ok");
            toast("配置已保存");
            render();
          })
          .catch(function (err) {
            setStatus("保存失败", "err");
            toast(err.message, true);
          });
      }
      $("api-save").addEventListener("click", submitApi);
      $("api-guard-save").addEventListener("click", submitApi);
      $("api-cache").addEventListener("click", function () {
        api("/api/admin/cache", { method: "POST" })
          .then(function () {
            toast("缓存已清空");
          })
          .catch(function (err) {
            toast(err.message, true);
          });
      });
      return;
    }

    $("pw-save").addEventListener("click", function () {
      var oldPw = $("pw-old").value;
      var newPw = $("pw-new").value;
      var repeat = $("pw-repeat").value;
      if (newPw.length < 8) {
        toast("新密码至少 8 位", true);
        return;
      }
      if (newPw !== repeat) {
        toast("两次输入的新密码不一致", true);
        return;
      }
      api("/api/admin/password", { method: "POST", body: { old_password: oldPw, new_password: newPw } })
        .then(function () {
          $("pw-old").value = "";
          $("pw-new").value = "";
          $("pw-repeat").value = "";
          state.passwordDefault = false;
          applyPasswordNote();
          toast("密码已修改");
        })
        .catch(function (err) {
          toast(err.message, true);
        });
    });
  }

  /* ---------------------------------------------------------------- 启动 */
  function boot() {
    var theme = localStorage.getItem("tdp-theme");
    if (theme === "dark") document.documentElement.dataset.theme = "dark";

    bindLogin();
    bindShell();

    api("/api/admin/session").then(function (res) {
      if (res.ok) {
        loadAll();
      } else {
        showLogin();
        $("login-pass").focus();
      }
    }).catch(function () {
      showLogin();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
