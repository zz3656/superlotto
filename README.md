# 大乐透选号台 · SuperLotto

[![Build & Push Docker Image](https://github.com/zz3656/superlotto/actions/workflows/docker.yml/badge.svg)](https://github.com/zz3656/superlotto/actions/workflows/docker.yml)
[![Docker Pulls](https://img.shields.io/docker/pulls/zz3656/superlotto)](https://hub.docker.com/r/zz3656/superlotto)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

中国体育彩票「超级大乐透」的自托管工具：官方开奖数据、按期号自动套用规则版本的验票引擎、统计分析与选号生成器。
一个 Node 进程（零第三方依赖）+ 一份静态前端，打成单容器，跑在 NAS 上，手机浏览器打开即用（可添加到主屏幕）。

![界面](docs/screenshots.png)

*手机端：开奖（含个人条与 8 亿奖池刻度）、选号结果（逐注理由）、统计（热力网格 + 理论值对照）、我的（账号、投入/中奖/待开奖、逐注验票）。*

宽屏（≥900px）自动切换为左侧边栏导航，内容区居中，不再是把 6 个菜单塞进底部横条：

![桌面版](docs/desktop.png)

> **它不做预测。** 每注号码的中奖概率完全相同（一等奖 1/21,425,712）。统计与「策略」只改变号码的形态分布，
> 不改变概率。本工具不构成投注建议，请理性购彩，未成年人不得购买彩票。

---

## 功能

| 页面 | 内容 |
|---|---|
| 开奖 | 最新一期号码、形态（和值/奇偶/大小/三区/连号）、奖池进度（含 8 亿阈值刻度）、一/二等奖单注奖金与注数、三至七等奖固定奖、**快捷验票**（粘贴一注号码对照最新一期，不保存）、下期开奖倒计时与停售时间、最近 10 期、一键同步 |
| 期次详情 | 单期完整奖级明细、奖池前后值、固定奖档位、复制号码 |
| 选号 | 7 种策略（纯随机 / 均衡形态 / 热号优先 / 冷号回补 / 遗漏优先 / 避开上期 / 自定义约束）、排除与必含号码、和值/奇偶/连号/重号约束、追加与倍数、成本实时计算、生成理由逐注可解释 |
| 复式 / 胆拖 | 前区/后区胆拖点选，注数与金额实时结算，单张 2 万/3 万上限告警，一键复制投注单 |
| 统计 | 30/50/100/200/全部 窗口；号码热力网格（出现次数+遗漏标记）、热号/冷号/遗漏榜、和值分布（实际 vs 精确理论值）、奇偶/大小/三区/连号/重号/尾数分布、后区分布 |
| 预测 | 每期自动生成一注「综合评分」号码并**冻结存档**，开奖后自动核对奖级与金额；同时用同期 20 注随机号码做基线，判断结果是否只是噪声 |
| 我的 | 账号体系（注册/登录/改密/退出）、号码只存自己名下、按期号与状态筛选（记住筛选）、**修改备注 / 追加 / 倍数**、**每注只对照自己买的期号验票**（未开奖显示「待开奖」）、投入/中奖/净额/中奖率汇总、中奖记录、CSV 导出；管理员可重置密码、升降管理员、删号、**JSON 备份与恢复** |
| 规则 | 玩法、7 奖级奖金表（< 8 亿 / ≥ 8 亿两档）、追加投注的真实作用、13 个中奖条件的中奖概率、返奖率、三个历史规则版本 |

其他：浅色/深色主题（跟随系统 / 浅色 / 深色三档）、大字模式、PWA（可添加到主屏幕，离线可看上次数据）。

### 账号

- **第一个注册的账号自动成为管理员**；之后注册的都是普通账号。
- **全站需要登录**：打开页面先到登录/注册页，未登录时除了健康检查与登录接口，所有 API 都返回 401。
- 口令用 scrypt 加盐散列存储；会话是服务端会话（HttpOnly + SameSite=Lax Cookie，30 天），改密或重置密码会立刻踢掉该账号的其它会话。
- 登录失败 5 次锁定 15 分钟；写操作要求 `application/json`，降低 CSRF 面。
- 号码按 `userId` 隔离，别人登录看不到你的号码本；删除账号会连带删除其号码。
- 管理员在「我的 → 管理员 · 账号管理」里可以重置密码（生成一次性临时密码）、升降管理员、删除账号（至少保留一个管理员）。

## 预测功能：一场对照实验

![预测页](docs/predict.png)


页面「预测」里每期会冻结一注号码，开奖后自动核对。**它不是预测能力**，而是一个诚实的记录实验：

- **模型**：`comprehensive-v1` —— 遗漏回补（60%）+ 近期热度（40%）加权抽样，再叠加形态约束（和值 65–125、奇偶 2:3 或 3:2、最多 1 组连号、至少覆盖两个区间）。
- **冻结**：同一期号只生成一次，写入 `data/predictions.json` 后不再改动；期号作为随机种子，所以同一期永远得到同一注。
- **不看未来**：只给「还没开奖的下一期」生成，已经开奖的期次不会补预测，避免用事后数据。
- **随机基线**：同期用纯随机生成 20 注（不花钱），和模型同台比较。样本越多，模型越会收敛到和随机一样——这正是要展示的。

```bash
curl -s http://<NAS-IP>:8848/api/predictions     # 需要登录 Cookie
```

## 规则口径（已核对官方原文与历史数据）

- **玩法**：前区 01–35 选 5，后区 01–12 选 2；基本投注 2 元/注；追加投注 +1 元/注。
- **开奖**：每周一、三、六 21:25 开奖，当日 21:00 停售；兑奖期 60 个自然日；单张基本投注 ≤ 20000 元、含追加 ≤ 30000 元。
- **现行规则（2026 版，7 个奖级）**：自第 26014 期（2026-02-02 开奖）起执行，
  依据国家体育总局体育彩票管理中心 2026-01-16 公告（财综〔2025〕51 号）。
  - 13 个中奖条件不变，9 个奖级合并为 7 个：`5+0` 与 `4+2` 合并为三等奖，`4+0` 与 `3+2` 合并为五等奖。
  - 奖池 ≥ 8 亿元时，三至七等奖由 5000/300/150/15/5 元上浮为 6666/380/200/18/7 元。
  - 追加投注**只**加浮动奖（一、二等奖），按基本投注单注奖金的 80% 计付。
- **历史版本**：2019 版（9 个奖级，第 19019 期—第 26013 期）、2007 版（6 个奖级，第 07001 期—第 19018 期）。
  验票时按**期号**自动选择规则版本，不会用新规则去算旧彩票。
- 固定奖金额、8 亿阈值档位、追加比例均已用官方历史开奖数据逐期回归校验（见 `test/rules.test.mjs`）。

## 部署（Docker Compose）

镜像同时提供 `linux/amd64` 与 `linux/arm64`，x86 NAS 和 ARM 小主机都能直接拉。**不需要克隆源码**。

### 三条命令跑起来

```bash
mkdir -p ~/superlotto && cd ~/superlotto
curl -O https://raw.githubusercontent.com/zz3656/superlotto/main/docker-compose.yml
docker compose up -d
```

打开 `http://<NAS-IP>:8848`。

### compose 文件

`docker-compose.yml` 的全部内容如下，也可以直接把这段粘到 NAS 的「Docker → 项目 → 新建」里：

```yaml
services:
  superlotto:
    image: zz3656/superlotto:latest
    container_name: superlotto
    restart: unless-stopped
    ports:
      - "${APP_PORT:-8848}:8080"     # 宿主机端口:容器端口
    environment:
      TZ: "${TZ:-Asia/Shanghai}"
      REGISTRATION_OPEN: "${REGISTRATION_OPEN:-true}"
      REGISTRATION_CODE: "${REGISTRATION_CODE:-}"
      SYNC_INTERVAL_MIN: "${SYNC_INTERVAL_MIN:-15}"
      SYNC_FAST_SEC: "${SYNC_FAST_SEC:-60}"
      SYNC_WAIT_MIN: "${SYNC_WAIT_MIN:-50}"
      TRUST_PROXY: "${TRUST_PROXY:-false}"
    volumes:
      - ./data:/data                 # 全部数据都在这里
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 6s
      retries: 3
      start_period: 20s
```

需要改配置时，在同目录建一个 `.env`（参考 [.env.example](.env.example)），compose 会自动读取：

```bash
cp .env.example .env
# 至少把 REGISTRATION_CODE 改成自己的
docker compose up -d
```

### 从源码构建（想改代码时）

```bash
git clone https://github.com/zz3656/superlotto.git && cd superlotto
cp .env.example .env
docker compose -f docker-compose.build.yml up -d --build
```

### 升级

```bash
cd ~/superlotto
docker compose pull && docker compose up -d
```

数据在 `./data`，升级不会动它。

### 备份与恢复

只需要备份一个目录：

```bash
tar czf superlotto-data-$(date +%F).tar.gz data/
```

恢复时把 `data/` 放回 compose 同目录再 `docker compose up -d` 即可。里面是开奖记录、账号（口令为 scrypt 加盐散列）、号码、会话。

管理员也可以在「我的 → 备份与恢复」里下载 JSON 备份（开奖、账号散列、号码与预测，**不含会话**），并用它一键覆盖恢复；恢复接口会校验文件结构，恢复后已不存在账号的会话会自动失效。

### 不用 compose 也可以

```bash
docker run -d --name superlotto --restart unless-stopped \
  -p 8848:8080 \
  -v /你的路径/superlotto-data:/data \
  -e TZ=Asia/Shanghai \
  -e REGISTRATION_CODE=换成你自己的邀请码 \
  zz3656/superlotto:latest
```

### 本地开发（不用容器）

```bash
npm start          # 默认 0.0.0.0:8080，DATA_DIR=./data
PORT=8848 npm start
npm test           # 全部单元测试 + HTTP API 集成测试
npm run seed       # 从官方接口重建 data/seed.json
```

需要 Node ≥ 20.11（用到内置 `fetch`）。没有 npm 依赖，不需要 `npm install`。

### 数据目录

| 文件 | 内容 |
|---|---|
| `data/draws.json` | 开奖记录（首次启动从镜像内置种子复制，之后由定时同步更新） |
| `data/tickets.json` | 保存的号码 |
| `data/predictions.json` | 每期冻结的预测号码与核对结果（运行时自动创建，不随仓库分发） |
| `data/users.json` | 账号（口令为 scrypt 加盐散列，无明文） |
| `data/sessions.json` | 登录会话（只存令牌的 SHA-256） |

删掉 `draws.json` 会重新从内置种子（全量历史，约 2900 期）初始化。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8080` | 容器内监听端口 |
| `DATA_DIR` | `/data`（镜像内） | 数据目录，compose 挂载 `./data` |
| `REGISTRATION_OPEN` | `true` | 是否允许自助注册。设 `false` 后只能由管理员建号 |
| `REGISTRATION_CODE` | 空 | 非空时注册需填邀请码。穿透到公网时建议设置 |
| `SYNC_INTERVAL_MIN` | `15` | 非开奖时段的兜底同步间隔（分钟），`0` 表示关闭后台同步并跳过启动时自动同步 |
| `SYNC_FAST_SEC` | `60` | 开奖窗口内的轮询间隔（秒），最小 20 |
| `SYNC_WAIT_MIN` | `50` | 开奖后等结果的最长分钟数，超过转慢速 |
| `TRUST_PROXY` | `false` | 信任反向代理的 `X-Forwarded-For/Proto`。仅放在可信反代后面时设 `true`，否则伪造来源 IP 可绕过登录限流 |
| `TZ` | `Asia/Shanghai` | 时区，影响下期开奖/停售时间计算 |

## 部署到 NAS（fnOS / 群晖 / unRAID 等）

**fnOS**：Docker → 项目 → 新建，把上面的 compose 内容粘进去，项目目录填 `/vol1/1000/docker/superlotto`，启动即可。项目目录下会自动生成 `data/`。

**群晖**：Container Manager → 项目 → 新增，来源选「创建 docker-compose.yml」，粘贴同样内容。

**unRAID / 命令行**：`mkdir -p /mnt/user/appdata/superlotto && cd 该目录 && curl -O .../docker-compose.yml && docker compose up -d`。

端口默认映射到宿主机 **8848**（改 `.env` 里的 `APP_PORT` 即可）。

**反向代理 / 穿透域名**：把域名指到 `NAS-IP:8848`，容器只跑 HTTP，TLS 交给穿透/反代（Cloudflare Tunnel、frp + Caddy、Nginx Proxy Manager 都行）。

暴露到公网前建议设置 `REGISTRATION_CODE`（或 `REGISTRATION_OPEN=false`），否则任何人注册一个账号就能用你的实例存号码。

`/api/health` 可直接给反代做健康检查；应用不依赖 `X-Forwarded-*`。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查 |
| GET | `/api/overview` | 最新开奖、奖池、下期开奖、最近 10 期、成员、同步状态 |
| GET | `/api/draws?limit=&before=` | 开奖列表 |
| GET | `/api/draws/:issue` | 单期详情 |
| GET | `/api/stats?window=100\|all` | 统计（频率/遗漏/和值/形态/区间/尾数） |
| GET | `/api/rules` | 规则版本、奖级、概率、期望回报 |
| GET | `/api/auth/me` | 当前登录用户与注册策略 |
| POST | `/api/auth/register` | 注册（首个账号成为管理员） |
| POST | `/api/auth/login` | 登录（失败限流） |
| POST | `/api/auth/logout` | 退出 |
| POST | `/api/auth/password` | 修改密码 |
| GET | `/api/tickets?issue=&status=` | 我的号码（可按期号与待开奖/已中奖/未中奖筛选；每注按自己的期号验票） |
| POST | `/api/tickets` | 保存号码（同一期同号码会去重） |
| PATCH | `/api/tickets/:id` | 修改自己的号码备注、追加、倍数 |
| DELETE | `/api/tickets/:id` | 删除号码 |
| GET | `/api/predictions` | 预测记录：本期冻结号码、历史核对、模型/随机/理论对照 |
| POST | `/api/predictions/run` | 为下一期生成预测（幂等，同一期只生成一次） |
| GET | `/api/me/summary` | 个人汇总：投入/中奖/待开奖/按期号明细/中奖记录 |
| GET | `/api/me/export.csv` | 导出全部号码与中奖结果为 CSV |
| GET | `/api/admin/users` | 账号列表（管理员） |
| POST | `/api/admin/users/:id/reset` | 重置密码（管理员） |
| POST | `/api/admin/users/:id/role` | 设为/取消管理员（管理员） |
| DELETE | `/api/admin/users/:id` | 删除账号（管理员） |
| GET | `/api/admin/backup` | 下载 JSON 数据备份（管理员，不含会话） |
| POST | `/api/admin/restore` | 用备份文件覆盖恢复数据（管理员） |
| POST | `/api/generate` | 选号（strategy/count/window/filters/append/multiple） |
| POST | `/api/evaluate` | 批量验票 |
| POST | `/api/tools/combos` | 复式胆拖注数计算 |
| POST | `/api/sync` | 立即同步（管理员，`{full:true}` 全量回补） |

除 `/api/health` 以及登录/注册/退出（`/api/auth/me`、`login`、`register`、`logout`）外，所有接口都需要登录 Cookie；管理接口还需要 `role=admin`。所有写请求（含登录/注册/退出）必须带 `Content-Type: application/json`，否则返回 415。

## 数据来源

开奖与奖级数据来自中国体彩网官方接口
`https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry?gameNo=85`（gameNo 85 = 超级大乐透）。
启动时若本地数据缺失会全量回补（约 30 次请求）。之后的同步是**开奖感知**的：

- 每周一、三、六 **21:25 之后进入「等结果」窗口**：每 `SYNC_FAST_SEC`（默认 60）秒拉一次，一拿到当期就停。
- 窗口超过 `SYNC_WAIT_MIN`（默认 50）分钟还没公布（休市、延迟），自动转回慢速轮询，不会一直每分打接口。
- 其余时间每 `SYNC_INTERVAL_MIN`（默认 15）分钟兜底检查一次；失败按 2/4/8 倍退避。
- 重启后如果发现本地最新一期早于「最近一次开奖时刻」，开机会立刻补同步。

首页「数据更新于」下面会显示当前处于哪种模式、下次检查时间，不用猜。
官方接口不可达时，界面照常展示本地已有数据，只是「数据更新于」不会变。

## 开源与发布

- 仓库：<https://github.com/zz3656/superlotto>（MIT）
- 镜像：<https://hub.docker.com/r/zz3656/superlotto>

推送 `main` 会跑 `.github/workflows/docker.yml`：先跑全部单元测试与 HTTP API 集成测试，再构建镜像、起容器打 `/api/health` 做冒烟验证（同时校验未登录访问受保护接口返回 401），通过后才推镜像。

打标签发版（会额外产出 `X.Y.Z` / `X.Y` 标签的镜像，`latest` 始终跟随 `main`）：

```bash
git tag v0.3.0 && git push origin v0.3.0
```

需要在仓库 **Settings → Secrets and variables → Actions** 里配置两个 secret，否则流水线只做构建校验、不推送：

| Secret | 值 |
|---|---|
| `DOCKERHUB_USERNAME` | `zz3656` |
| `DOCKERHUB_TOKEN` | Docker Hub → Account settings → Security → New Access Token（读+写权限） |

## 目录结构

```
server/        零依赖后端：index(HTTP+路由) auth(账号/会话) rules(规则引擎) stats(统计) generate(选号) sync(同步) store(存储)
public/        前端：index.html + css/app.css + js/{app,api,ui,util}.js + js/pages/*
data/seed.json 内置全量历史开奖数据（首次启动的种子）
docker-compose.yml        用现成镜像部署（推荐）
docker-compose.build.yml  从源码构建
.env.example              端口 / 注册策略 / 同步节拍
scripts/       build-seed.mjs 重建种子
test/          node:test 单元测试 + HTTP API 集成测试
.github/       GitHub Actions：测试 → 容器冒烟 → 多架构镜像推送
```

## 许可

MIT。仅供个人学习与自用。彩票相关规则与开奖数据版权归国家体育总局体育彩票管理中心所有。
