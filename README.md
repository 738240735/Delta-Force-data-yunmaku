# 三角洲数据展示平台

一个开箱即用的三角洲行动数据看板：交易行实时价格、弹药行情指数、物品战备值差额，外加一个扫码读取自己账号的战绩查询页。
后端只用 Python 标准库，前端是原生 HTML/CSS/JS，**没有任何第三方依赖**，克隆下来 `python app.py` 就能跑。

数据来自 [云码库 API](https://api.yunmaku.com)。可以把它当成一个数据站模板，换成任意行情数据源。

## 特性

- **零依赖**：Python 3.9+ 标准库 `http.server`，不需要 pip install
- **密钥不落地到浏览器**：页面只请求同源 `/api/*`，由后端注入 `X-API-Key` 转发，因此也不需要开 CORS
- **省点数**：同一查询 60 秒内复用服务端缓存，翻页、切分类不重复扣费
- **离线演示**：没有密钥时自动进入演示模式，用仓库内置样例数据渲染完整界面
- **代理白名单**：只放行固定的接口路径，不会被当成任意请求转发器
- **战绩查询（可选）**：扫码授权后读取自己的段位、资产、干员与最近对局；登录凭证只存本机浏览器，退出即清
- **浅色 / 深色主题**、移动端侧栏抽屉、表格自适应，涨跌红绿配色与游戏内一致

## 快速开始

```bash
git clone <this-repo>
cd triangle-data-platform

# 方式一：配置文件
cp config.example.json config.json    # 填入 api_key

# 方式二：环境变量
export YUNMAKU_API_KEY=你的密钥

python app.py
# 打开 http://127.0.0.1:8000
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
| `record_base` | `YUNMAKU_RECORD_BASE` | 空 | 战绩数据服务地址，留空则该页走演示数据 |
| `record_api_key` | `YUNMAKU_RECORD_KEY` | 空 | 战绩数据服务的密钥，与行情密钥分开计 |
| `port` | `PORT` | `8000` | 监听端口 |
| `host` | `HOST` | `127.0.0.1` | 监听地址 |
| `cache_ttl` | `CACHE_TTL` | `60` | 缓存秒数，`0` 表示关闭 |

`config.json` 已在 `.gitignore` 中，不会被提交。

战绩模块与行情模块各自独立：行情没配密钥不会影响战绩，反之亦然。
`record_base` / `record_api_key` 留空时，战绩页只显示演示数据，不会对外发起任何请求。

## 用到的接口

| 代理路径 | 上游接口 | 说明 | 点数 |
| --- | --- | --- | --- |
| `/api/trade` | `/v1/trade` | 交易行在售物品实时价格 | 1 |
| `/api/ammo` | `/v1/ammo` | 弹药价格与弹药指数走势 | 1 |
| `/api/preparedness` | `/v1/trade/preparedness` | 物品战备值差额 | 2 |

支持的查询参数（由前端透传）：

- `page`、`page_size`：分页，`page_size` 上限 200
- `keyword`：按名称搜索（注意是 `keyword`，不是 `q`）
- `category`：交易行分类，如 `collection`、`protect`、`helmet`、`backpack`
- `sort` + `order`：如 `sort=current_price&order=desc`；弹药可用 `grade=5` 按等级筛选

### 战绩查询（可选模块）

战绩不是行情数据，它属于账号隐私数据，必须先由本人扫码授权。因此它单独占一组代理路由，
且只有 `record_base` / `record_api_key` 都配好才会真正连上游：

| 代理路径 | 作用 | 需要的参数 |
| --- | --- | --- |
| `/api/record/qr` | 取登录二维码（返回图片与一次性凭证） | — |
| `/api/record/status` | 轮询扫码状态 `pending` / `scanned` / `done` | `token` |
| `/api/record/role` | 角色基本信息与资产 | `token` |
| `/api/record/report` | 赛季汇总：段位分、场次、撤离率、战损比 | `token`、`queue=sol` |
| `/api/record/record` | 最近对局列表（分页） | `token`、`queue=sol`、`size`、`after` |
| `/api/record/operators` | 干员编号与名称对照（静态，缓存一小时） | — |

- 登录凭证（`token`）只走 `X-Framework-Token` 请求头，不拼进 URL，避免留在访问日志与 `Referer` 里。
- `token` 有格式白名单，`action` 有固定白名单，参数名也是固定白名单，不接受任意透传。
- 前端把凭证存在 `localStorage`，点「退出授权」即删除；换浏览器就是重新扫码。
- 上游报错会先过一层清洗，不会把内部地址、堆栈信息回显到页面。

## 目录结构

```
triangle-data-platform/
├── app.py                  # 静态托管 + 接口代理 + 缓存 + 演示模式 + 战绩代理
├── config.example.json     # 配置模板
├── web/
│   ├── index.html          # 页面骨架（侧栏 / 顶栏 / 内容容器）
│   ├── assets/
│   │   ├── app.css         # 设计变量、布局、表格、响应式
│   │   ├── app.js          # 路由、取数、渲染、canvas 走势图、扫码流程
│   │   └── favicon.svg
│   └── mock/               # 离线演示数据
│       ├── trade.json
│       ├── ammo.json
│       ├── preparedness.json
│       ├── record-role.json
│       ├── record-report.json
│       ├── record-list.json
│       └── record-operators.json
└── LICENSE
```

页面视图与 hash 路由：`#/market` 交易大盘、`#/trade` 交易行、`#/ammo` 弹药行情、
`#/preparedness` 战备值、`#/record` 战绩查询、`#/about` 接口与部署。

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
    }
}
```

启动命令：`python app.py --host 127.0.0.1 --port 8000`，用 systemd 或 supervisor 守护。
公网部署时建议加 HTTPS，并把 `cache_ttl` 调大（例如 120）以减少上游请求。

## 说明

- 本项目是第三方开发者工具，与《三角洲行动》官方无任何关联；游戏名称、图标与素材版权归原权利人所有。
- 数据仅供参考，交易决策请自行判断。
- 战绩页读取的是**你自己授权账号**的数据，凭证保存在本机浏览器，不会上传到本项目的任何位置；
  站点部署者也只能看到转发请求本身，看不到凭证内容以外的账号隐私。
- 若要把 `mock/` 里的样例数据换成自己的，保持与原响应结构一致即可，`app.py` 的演示分支只依赖 `data.items`（战绩样例为 `data.data.list`）。

## License

[MIT](LICENSE)
