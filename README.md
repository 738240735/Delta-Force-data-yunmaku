# 三角洲数据展示平台

一个开箱即用的《三角洲行动》数据看板：交易行实时价格、弹药行情指数、物品战备值差额、特勤处制造收益，外加一个扫码读取自己账号的战绩查询页。
后端只用 Python 标准库，前端是原生 HTML/CSS/JS，**没有任何第三方依赖**，克隆下来 `python app.py` 就能跑。

![交易行](docs/screenshot-trade.png)
![交易大盘](docs/screenshot-market.png)

## 配套工具站

行情数据和下面这个站同源，日常真用得上的也是它：

**[yunmaku.com](https://www.yunmaku.com)** —— 三角洲行动工具站

- **找改枪码**：按枪械与配件组合检索社区分享的改枪码，一键复制进游戏，也能反解任意官方码
- **卡战备**：填一个战备值门槛，自动算出最省钱的配装方案，另含「大胸挂前提下最低成本」这一路算法
- **特勤处制造**：四台三级的配方收益排行，材料价跟交易行实时联动
- 还有交易行实时行情、改枪模拟器、干员数值、每日行情日报

本项目是它数据层的开源版：同一套接口，自己部署也能跑起来。

## 数据从哪来

- **行情**：来自 [云码库 API](https://api.yunmaku.com)（交易行、弹药、战备值、制造四组接口），`X-API-Key` 鉴权，该接口目前注册即可免费调用。
  本项目只做同源转发与缓存，**不含任何抓取脚本**，换成任意行情数据源也能用。
- **战绩**：手机 QQ / 微信官方扫码授权，直连腾讯官方数据接口（`wegame.py`），零密钥、不经第三方、凭证只在服务端内存。


## 特性

- **零依赖**：Python 3.9+ 标准库 `http.server`，不需要 pip install
- **密钥不落地到浏览器**：页面只请求同源 `/api/*`，由后端注入 `X-API-Key` 转发，因此也不需要开 CORS
- **省调用**：同一查询 60 秒内复用服务端缓存，翻页、切分类不重复请求
- **离线演示**：没有密钥时自动进入演示模式，用仓库内置样例数据渲染完整界面
- **代理白名单**：只放行固定的接口路径，不会被当成任意请求转发器
- **战绩查询（内置）**：手机 QQ 或微信扫码授权后读取自己的段位、资产、干员与最近对局；QQ 区与微信区各扫各码，授权链路自带，零密钥、不接第三方服务，凭证只在服务端内存
- **特勤处制造**：四个制造台 × 三档台子等级的成品配方，展开行看材料清单、各等级时长与解锁条件，按预估利润 / 时均利润排序找收益最高的产物
- **浅色 / 深色主题**、移动端侧栏抽屉、表格自适应，涨跌红绿配色与游戏内一致
- **后台管理**：`/admin` 里改站点名称、浏览器标题、页面描述、页脚、公告，以及接口地址与密钥；密钥只回显前三位与后四位，密码以 PBKDF2 哈希保存在本地

## 快速开始

```bash
git clone git@github.com:738240735/Delta-Force-data-yunmaku.git
cd Delta-Force-data-yunmaku

# 方式一：配置文件
cp config.example.json config.json    # 填入 api_key

# 方式二：环境变量
export YUNMAKU_API_KEY=你的密钥

python app.py
# 打开 http://127.0.0.1:8000
# 后台在 http://127.0.0.1:8000/admin，账号 admin、初始密码 123456
```

没有密钥也想看看效果：

```bash
python app.py --mock
```

命令行参数：

| 参数 | 说明 |
| --- | --- |
| `--port 8080` | 监听端口，默认 8000 |
| `--host 0.0.0.0` | 监听地址，默认 127.0.0.1 |
| `--mock` | 强制使用内置样例数据 |

## 配置

配置优先级：命令行 > 环境变量 > `config.json` > 内置默认值。

| 键 | 环境变量 | 默认 | 说明 |
| --- | --- | --- | --- |
| `api_key` | `YUNMAKU_API_KEY` | 空 | 云码库 API 密钥，留空即进入演示模式 |
| `base_url` | `YUNMAKU_BASE_URL` | `https://api.yunmaku.com` | 网关地址 |
| `port` | `PORT` | `8000` | 监听端口 |
| `host` | `HOST` | `127.0.0.1` | 监听地址 |
| `cache_ttl` | `CACHE_TTL` | `60` | 缓存秒数，`0` 表示关闭 |
| `guard_same_origin` | — | `true` | 只放行本站页面发起的请求 |
| `trust_proxy` | — | `false` | 取 `X-Forwarded-For` 里的真实 IP（放在反代后面时必须开） |
| `rate_limit` | — | `60` | 单 IP 在窗口内允许的请求数 |
| `rate_window` | — | `60` | 限速滑动窗口秒数 |
| `deep_limit` | — | `600` | `page × page_size` 的上限，`0` 表示不限制 |

`config.json` 已在 `.gitignore` 中，不会被提交。

战绩模块与行情模块各自独立：行情没配密钥不会影响战绩，反之亦然。
战绩默认走内置通道，不需要配任何密钥，也不需要第三方服务。

## 用到的接口

| 代理路径 | 上游接口 | 说明 | 点数 |
| --- | --- | --- | --- |
| `/api/trade` | `/v1/trade` | 交易行在售物品实时价格 | 1 |
| `/api/ammo` | `/v1/ammo` | 弹药价格与弹药指数走势 | 1 |
| `/api/preparedness` | `/v1/trade/preparedness` | 物品战备值差额 | 2 |
| `/api/crafting` | `/v1/crafting` | 特勤处制造配方与预估利润 | 1 |

支持的查询参数（由前端透传）：

- `page`、`page_size`：分页，`page_size` 上限 200
- `keyword`：按名称搜索（注意是 `keyword`，不是 `q`）
- `category`：交易行分类，如 `collection`、`protect`、`helmet`、`backpack`
- `sort` + `order`：如 `sort=current_price&order=desc`；弹药可用 `grade=5` 按等级筛选

制造接口额外支持：

- `place`：制造台，`workbench` 工作台 / `armory` 军械台 / `pharmacy` 制药台 / `tech` 电子台
- `required_level`：台子等级 `1`–`3`
- `has_missing_price`：是否包含材料缺价的配方，默认 `false`（缺价配方算出的利润不可靠，前端默认不列出）
- `sort`：`estimated_profit`、`profit_per_hour`、`period_hours`、`today_max_profit`、`seven_day_max_profit`、`estimated_revenue`
- `min_profit`、`max_profit`：按预估利润区间筛选

### 接口不可用时的兜底

行情接口临时挂掉时，页面不会直接变成空白，而是用**最近一次成功取到的数据**顶上：

- 每次成功取到行情，都会把响应存一份到 `cache/snapshots.json`（只是本地文件，随 `.gitignore` 忽略，不会进版本库）；
- 上游报错时自动回退到快照，并带上 `X-Stale: 1` 与 `X-Snapshot-At` 响应头；
- 页面顶部会出现一条琥珀色提示「数据服务暂时不可用，当前展示最近一次成功取到的数据（12-29 16:37）」，价格不会被当成实时价；
- 超过 6 小时（`app.py` 里的 `SNAP_MAX_AGE`）就不再顶上，避免拿隔夜价当现价；把它改成 `0` 即可完全关闭兜底；
- 战绩是账号隐私数据，不写快照，也不会落盘。

### 战绩查询（内置通道）

战绩属于账号隐私数据，必须先由本人扫码授权。本项目的做法是自己完成整条授权链路，
**不依赖任何第三方战绩服务、也不需要任何密钥**：

1. 页面先选账号区（QQ 区 / 微信区），后端生成对应平台的登录二维码，前端轮询扫码状态
   （`pending` / `scanned` / `done`）；
2. 扫码确认后，后端把一次性票据换成账号标识与访问凭证，凭证只存在于**服务端内存**，
   两小时自动失效，进程重启即全部作废；
3. 拿到凭证后由后端直接请求腾讯官方的游戏数据接口，加工成页面需要的结构；
4. 浏览器全程只持有本项目自己签发的会话号，既看不到平台凭证，也碰不到官方接口。

两个账号区走的是同一套数据结构，区别只在登录链路与请求里带的账号类型（`qc` / `wx`）：
QQ 区是 QQ 扫码登录，微信区是微信扫码登录；二维码都由各自官方登录页签发，不需要自备应用资质。

| 代理路径 | 作用 | 需要的参数 |
| --- | --- | --- |
| `/api/record/enabled` | 探测本机是否具备扫码通道（返回 `enabled` 与原因） | — |
| `/api/record/qr` | 取登录二维码（返回图片与一次性凭证） | `platform=qq` 或 `platform=wx` |
| `/api/record/status` | 轮询扫码状态 `pending` / `scanned` / `done` | `token` |
| `/api/record/role` | 角色基本信息与资产 | `token` |
| `/api/record/report` | 赛季汇总：段位分、场次、撤离率、战损比 | `token`、`queue=sol` |
| `/api/record/record` | 最近对局列表（分页） | `token`、`queue=sol`、`size`、`after` |
| `/api/record/operators` | 干员编号与名称对照（静态，缓存一小时） | — |

- 缺少通道模块（`wegame.py`）时，除 `enabled` 外的战绩接口统一返回 `501` 与一句说明，战绩页显示「暂未开放」，其余板块不受影响，不会 500、不会暴露内部细节。
- 登录凭证（`token`）只走 `X-Framework-Token` 请求头，不拼进 URL，避免留在访问日志与 `Referer` 里。
- `token` 有格式白名单，`action` 有固定白名单，参数名也是固定白名单，不接受任意透传。
- 前端只在 `localStorage` 里留一个本项目签发的会话号，点「退出授权」即删除；换浏览器就是重新扫码。
- 报错会先过一层清洗，不会把内部地址、堆栈信息回显到页面。

## 访问节流

四个行情代理是给本页面前端用的同源接口，不需要密钥，但也不该让脚本顺手把整库搬走。
`app.py` 在转发前拦三道，只作用于 `/api/trade`、`/api/ammo`、`/api/preparedness`、`/api/crafting`，
静态资源与战绩接口不受影响。

| 闸门 | 规则 | 触发后的响应 |
| --- | --- | --- |
| 来源校验 | 优先看 `Sec-Fetch-Site`，缺这个头就比对 `Referer` / `Origin` 的域名与 `Host` 是否一致；`Host` 是本机地址时放行，方便本地调试 | `403 请求来源不合法` |
| 深分页门槛 | `page × page_size` 超过 `deep_limit` 直接拒绝，挡住顺着分页把数据翻完 | `403 超出公开浏览范围…` |
| 单 IP 限速 | 滑动窗口内请求数超过 `rate_limit` 就开始冷却：第一次 10 分钟，同 IP 再犯 1 小时 | `429` + `Retry-After` |

参数都在后台「接口与密钥 → 访问节流」里改，保存后立刻生效，不用重启。
被拦下的请求会在服务端日志里留一行 `[guard] ...`，只有服务端看得到，前端不会显示这些细节。

部署在 Nginx 之类反向代理后面时，务必打开「信任反向代理的真实 IP」，
否则 `X-Forwarded-For` 里的访客地址被忽略，所有请求都会被算成同一个 IP（也就是反代自己），
限速会退化成全站共用一个额度。

## 目录结构

```
Delta-Force-data-yunmaku/
├── app.py                  # 静态托管 + 接口代理 + 缓存 + 演示模式 + 战绩代理
├── admin.py                # 后台：站点信息、公告、接口密钥、改密、会话与登录限速
├── wegame.py               # 战绩内置通道：QQ / 微信扫码授权 + 官方数据接口 + 内存会话
├── config.example.json     # 配置模板
├── site.example.json       # 后台状态模板（站点信息 / 公告）
├── web/
│   ├── index.html          # 页面骨架（侧栏 / 顶栏 / 公告条 / 内容容器）
│   ├── admin.html          # 后台页面
│   ├── admin.css           # 后台样式（与主站共用一套设计变量）
│   ├── admin.js            # 后台交互
│   ├── assets/
│   │   ├── app.css         # 设计变量、布局、表格、响应式
│   │   ├── app.js          # 路由、取数、渲染、canvas 走势图、扫码流程
│   │   └── favicon.svg
│   └── mock/               # 离线演示数据
│       ├── trade.json
│       ├── ammo.json
│       ├── preparedness.json
│       ├── crafting.json
│       ├── record-role.json
│       ├── record-report.json
│       ├── record-list.json
│       └── record-operators.json
└── LICENSE
```

页面视图与 hash 路由：`#/market` 交易大盘、`#/trade` 交易行、`#/ammo` 弹药行情、
`#/preparedness` 战备值、`#/crafting` 特勤处制造、`#/record` 战绩查询。

## 后台管理

打开 `http://127.0.0.1:8000/admin` 登录，可以在网页里完成这些事，不用改文件、不用重启：

| 面板 | 能改什么 |
| --- | --- |
| 品牌 Logo | 上传 PNG / JPG / WEBP / GIF（512KB 以内）替换默认图标，也可填图片地址或一键恢复默认 |
| 站点信息 | 站点名称、副标题、浏览器标题、页面描述、页脚文字与链接 |
| 公告 | 增删改公告，选级别（通知 / 警示 / 好消息），可设启用与自动到期 |
| 接口与密钥 | 接口地址、缓存秒数、API 密钥（留空表示不修改，也可一键清空） |
| 安全 | 修改管理员密码 |

- **初始账号**：`admin` / `123456`。首次启动时写入 `site.json`，同时落一份提示到 `cache/admin-initial.txt`（该目录已被 gitignore）。
  只要还是默认密码，后台顶部会一直挂着一条黄色提醒，改掉之后自动消失。
  也可以用环境变量 `ADMIN_PASSWORD` 覆盖默认值：`ADMIN_PASSWORD=你的密码 python app.py`。
- **改密码**：在后台「安全」面板里改，新密码要求至少 8 位——比默认的 6 位更严，避免刚部署就被人撞开。
- **忘了密码**：删掉 `site.json` 里的 `"password"` 字段（或整个文件，站点内容会回到默认值）再启动，密码就重置回 `123456`。
- **存放位置**：站点信息、公告与密码哈希写在 `site.json`；接口地址与密钥仍写在 `config.json`。
  两者都在 `.gitignore` 里，仓库里只有 `site.example.json` 与 `config.example.json` 两份模板。
- **密钥不经浏览器**：后台只回显 `abc******wxyz` 这种遮蔽值，完整密钥既不进网页也不进前端 JS。
- **页面标题与描述**：首页 `title` / `meta description` 在服务端按后台配置注入，爬虫与分享卡片直接可读，
  不需要等 JS 跑完。
- **公告展示**：前台拉 `/api/site`，把最多 3 条有效公告渲染成顶部横幅，访客关掉的那条记在本地不再打扰。
- **Logo 落盘**：后台上传的图片按内容哈希命名存到 `web/assets/logo/`（该目录已被 gitignore，仓库里只有默认 `favicon.svg`），
  同时写进 `site.json` 的 `site.logo`；只保留最新一张，旧图自动清理。
- **登录保护**：同一 IP 10 分钟内输错 6 次锁定 10 分钟；会话 8 小时上限、2 小时空闲失效；
  `POST` 带 `Origin` 时校验同源，防跨站提交；Cookie 为 `HttpOnly` + `SameSite=Lax`。
- **改了数据源会清缓存**：保存接口配置后自动清空服务端缓存与旧快照，避免继续展示上一个源的价格。

## 部署到服务器

`app.py` 是单进程 HTTP 服务，放到 Nginx 后面即可：

```nginx
server {
    listen 80;
    server_name data.example.com;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

反代在这里会顶掉访客 IP，所以部署完记得去后台把「信任反向代理的真实 IP」打开，
再把 `Host` 与真实域名对上（来源校验比对的就是它）。

启动命令：`python app.py --host 127.0.0.1 --port 8000`，用 systemd 或 supervisor 守护。
公网部署时建议加 HTTPS，并把 `cache_ttl` 调大（例如 120）以减少上游请求。

## 说明

- 本项目是第三方开发者工具，与《三角洲行动》官方无任何关联；游戏名称、图标与素材版权归原权利人所有。
- 不想自己部署？直接用 **[yunmaku.com](https://www.yunmaku.com)**：找改枪码、卡战备、特勤处制造、交易行实时行情都在上面。
- 数据仅供参考，交易决策请自行判断。
- 战绩页读取的是**你自己授权账号**的数据，凭证保存在本机浏览器，不会上传到本项目的任何位置；
  站点部署者也只能看到转发请求本身，看不到凭证内容以外的账号隐私。
- 若要把 `mock/` 里的样例数据换成自己的，保持与原响应结构一致即可，`app.py` 的演示分支只依赖 `data.items`（制造样例为 `data.recipes`，战绩样例为 `data.data.list`）。
- `mock/crafting.json` 是按制造台 × 等级分层抽取的样例（覆盖四台三级的收益高低区间），不是全量配方；真实通道下会返回上游全部配方。

## 数据来源与安全

- 仓库里**没有密钥**：`config.json`、`site.json`、`cache/` 都在 `.gitignore` 里，clone 下来只有 `config.example.json` 与 `site.example.json` 两份模板，
  `api_key` 一栏是中文提示文字而不是真实值。
- 仓库里**没有抓取脚本**：本项目不抓取任何第三方站点，数据只从你自己配置的 `base_url`（默认 `https://api.yunmaku.com`）取；
  战绩走腾讯官方扫码页与官方数据接口，实现见 `wegame.py`。
- 仓库里**没有真实玩家数据**：`web/mock/*.json` 全部是 `DEMO-0001` 这类占位，昵称统一为「演示玩家」，不含任何真实账号、昵称或战绩。
  其中的物品价格是某一期交易行快照，只用于无密钥时把界面渲染完整。
- **扫码登录**：战绩查询走手机 QQ / 微信官方扫码页，二维码与授权都在官方域名下完成，本项目只做本地会话转发，不保存 Cookie、不落盘、不写日志。
- **别人能不能拿这份代码刷你的数据**：不能。接口鉴权在服务端（`X-API-Key`），密钥不在客户端；没有密钥只能看到 `mock/` 演示数据。
  真正的用量控制、限速与采集拦截都在接口服务那一侧，不依赖客户端代码保密。
  本站这一侧另有同源校验、单 IP 限速与深分页门槛三道节流（见上文「访问节流」），
  只挡住「拿脚本顺着本站代理翻数据」，不承诺绝对防护——真要彻底不给，只能整站加登录。
- **部署后第一件事**：登录 `/admin` 把默认密码 `123456` 改掉，后台顶部会一直提醒到改完为止。

## License

[MIT](LICENSE)
