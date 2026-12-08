# 大乐透选号台 · SuperLotto

中国体育彩票「超级大乐透」的自托管工具：官方开奖数据、按期号自动套用规则版本的验票引擎、统计分析与选号生成器。
一个 Node 进程（零第三方依赖）+ 一份静态前端，打成单容器，跑在 NAS 上，手机浏览器打开即用（可添加到主屏幕）。

![界面](docs/screenshots.png)

*左起：开奖（含 8 亿奖池刻度）、选号结果（逐注理由）、统计（热力网格 + 理论值对照）、规则（7 奖级与两档固定奖）。*

> **它不做预测。** 每注号码的中奖概率完全相同（一等奖 1/21,425,712）。统计与「策略」只改变号码的形态分布，
> 不改变概率。本工具不构成投注建议，请理性购彩，未成年人不得购买彩票。

---

## 功能

| 页面 | 内容 |
|---|---|
| 开奖 | 最新一期号码、形态（和值/奇偶/大小/三区/连号）、奖池进度（含 8 亿阈值刻度）、一/二等奖单注奖金与注数、三至七等奖固定奖、下期开奖倒计时与停售时间、最近 10 期、一键同步 |
| 期次详情 | 单期完整奖级明细、奖池前后值、固定奖档位、复制号码 |
| 选号 | 7 种策略（纯随机 / 均衡形态 / 热号优先 / 冷号回补 / 遗漏优先 / 避开上期 / 自定义约束）、排除与必含号码、和值/奇偶/连号/重号约束、追加与倍数、成本实时计算、生成理由逐注可解释 |
| 复式 / 胆拖 | 前区/后区胆拖点选，注数与金额实时结算，单张 2 万/3 万上限告警，一键复制投注单 |
| 统计 | 30/50/100/200/全部 窗口；号码热力网格（出现次数+遗漏标记）、热号/冷号/遗漏榜、和值分布（实际 vs 精确理论值）、奇偶/大小/三区/连号/重号/尾数分布、后区分布 |
| 我的 | 多成员分别保存号码、按期号筛选、**每注只对照自己买的期号验票**（未开奖显示「待开奖」）、投入/中奖/净额统计 |
| 规则 | 玩法、7 奖级奖金表（< 8 亿 / ≥ 8 亿两档）、追加投注的真实作用、13 个中奖条件的中奖概率、返奖率、三个历史规则版本 |

其他：浅色/深色主题（跟随系统或手动切换）、大字模式、PWA（可添加到主屏幕，离线可看上次数据）、可选访问 PIN。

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

## 快速开始

### 方式一：Docker Compose（NAS 推荐）

```bash
git clone <this repo> superlotto && cd superlotto
cp .env.example .env        # 可选：设置 APP_PORT / ACCESS_PIN
docker compose up -d --build
```

打开 `http://<NAS-IP>:8080`。

数据落在宿主机 `./data`：

| 文件 | 内容 |
|---|---|
| `data/draws.json` | 开奖记录（首次启动从镜像内的 `seed/draws.json` 复制，之后由定时同步更新） |
| `data/tickets.json` | 保存的号码 |
| `data/settings.json` | 成员列表 |

删掉 `draws.json` 会重新从内置种子（全量历史，约 2900 期）初始化。

### 方式二：本地直接跑

```bash
npm start          # 默认 0.0.0.0:8080，DATA_DIR=./data
PORT=8848 npm start
npm test           # 31 项单元测试（规则引擎 / 生成器 / 统计）
npm run seed       # 从官方接口重建 data/seed.json
```

需要 Node ≥ 20.11（用到内置 `fetch`）。没有 npm 依赖，不需要 `npm install`。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8080` | 容器内监听端口 |
| `DATA_DIR` | `/data`（镜像内） | 数据目录，compose 挂载 `./data` |
| `ACCESS_PIN` | 空 | 设置后，**写操作**（保存号码、成员管理、手动同步）需要 PIN；留空则全开放。穿透到公网时建议设置 |
| `SYNC_INTERVAL_MIN` | `15` | 自动同步间隔（分钟），`0` 表示只在启动时同步 |
| `TZ` | `Asia/Shanghai` | 时区，影响下期开奖/停售时间计算 |

## 部署到 NAS（fnOS / 群晖 / unRAID 等）

1. 把仓库放到 NAS 上（`git clone` 或直接拷贝目录），或用 `docker save superlotto:latest | gzip > superlotto.tar.gz` 传到 NAS 后 `docker load -i`。
2. `docker compose up -d`（fnOS 也可在「Docker → 项目 → 新建」里粘贴 compose 内容）。
3. 端口 `8080` 映射到宿主机，NAS 局域网内用 `http://<NAS-IP>:8080` 打开。

**反向代理 / 穿透域名**：把域名指到 `NAS-IP:8080` 即可，容器只跑 HTTP，TLS 交给穿透/反代（Cloudflare Tunnel、frp + Caddy、Nginx Proxy Manager 都行）。
`ACCESS_PIN` 建议在暴露到公网前设置，否则任何人都能往你的号码本里写东西（读操作永远是开放的）。

`X-Forwarded-*` 之类的头用不上，应用不依赖它们；`/api/health` 可直接给反代做健康检查。

## 手机安装（vivo / Android）

1. 手机浏览器打开你的域名。
2. **必须 HTTPS** 才能「安装」为应用（Service Worker 限制）；HTTP 下只能当普通网页用。
3. Chrome：菜单 → **添加到主屏幕 / 安装应用**。vivo 自带浏览器：菜单 → **添加到桌面**。
4. 装好后图标是红蓝双球，点开全屏无地址栏，离线也能看到上次同步的开奖数据（Service Worker 兜底）。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查 |
| GET | `/api/overview` | 最新开奖、奖池、下期开奖、最近 10 期、成员、同步状态 |
| GET | `/api/draws?limit=&before=` | 开奖列表 |
| GET | `/api/draws/:issue` | 单期详情 |
| GET | `/api/stats?window=100\|all` | 统计（频率/遗漏/和值/形态/区间/尾数） |
| GET | `/api/rules` | 规则版本、奖级、概率、期望回报 |
| GET | `/api/tickets?member=&issue=` | 我的号码（每注按自己的期号验票） |
| POST | `/api/tickets` | 保存号码 |
| DELETE | `/api/tickets/:id` | 删除号码 |
| GET/POST | `/api/members` | 成员列表 / 新建 |
| DELETE | `/api/members/:name` | 删除成员及其号码 |
| POST | `/api/generate` | 选号（strategy/count/window/filters/append/multiple） |
| POST | `/api/evaluate` | 批量验票 |
| POST | `/api/tools/combos` | 复式胆拖注数计算 |
| POST | `/api/sync` | 立即同步（`{full:true}` 全量回补） |

写操作若设置了 `ACCESS_PIN`，需带请求头 `X-Access-Pin`。

## 数据来源

开奖与奖级数据来自中国体彩网官方接口
`https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry?gameNo=85`（gameNo 85 = 超级大乐透）。
启动时若本地数据缺失会全量回补（约 30 次请求），之后每 `SYNC_INTERVAL_MIN` 分钟拉一次最新一页。
官方接口不可达时，界面照常展示本地已有数据，只是「数据更新于」不会变。

## 目录结构

```
server/        零依赖后端：index(HTTP+路由) rules(规则引擎) stats(统计) generate(选号) sync(同步) store(存储)
public/        前端：index.html + css/app.css + js/{app,api,ui,util}.js + js/pages/*
data/seed.json 内置全量历史开奖数据（首次启动的种子）
scripts/       build-seed.mjs 重建种子
test/          node:test 单元测试
```

## 许可

MIT。仅供个人学习与自用。彩票相关规则与开奖数据版权归国家体育总局体育彩票管理中心所有。
