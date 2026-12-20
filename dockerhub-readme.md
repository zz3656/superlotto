# SuperLotto 选号台 — 大乐透 · 双色球

自托管的大乐透 / 双色球工具：**官方开奖数据、按期号自动套用规则版本的验票引擎、统计分析与选号生成器**。页面顶栏可切换彩种（大乐透 / 双色球）。
一个 Node 进程（零第三方依赖）+ 一份静态前端，单容器部署，手机浏览器打开即用（可添加到主屏幕）。

[![GitHub](https://img.shields.io/badge/GitHub-zz3656%2Fsuperlotto-181717?logo=github)](https://github.com/zz3656/superlotto)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/zz3656/superlotto/blob/main/LICENSE)
![Platforms](https://img.shields.io/badge/platform-linux%2Famd64%20%7C%20linux%2Farm64-informational)

![界面](https://raw.githubusercontent.com/zz3656/superlotto/main/docs/screenshots.png)

> **它不做预测。** 每注号码的中奖概率完全相同（大乐透一等奖 1/21,425,712，双色球 1/17,721,088）。统计与「策略」只改变号码的形态分布，不改变概率。
> 本工具不构成投注建议，请理性购彩，未成年人不得购买彩票。

## 快速开始

```yaml
services:
  superlotto:
    image: zz3656/superlotto:latest
    container_name: superlotto
    restart: unless-stopped
    ports:
      - "8848:8080"
    environment:
      TZ: Asia/Shanghai
      REGISTRATION_CODE: "换成你自己的邀请码"
    volumes:
      - ./data:/data
```

```bash
docker compose up -d
```

或者单条命令：

```bash
docker run -d --name superlotto --restart unless-stopped \
  -p 8848:8080 -v ./data:/data \
  -e TZ=Asia/Shanghai -e REGISTRATION_CODE=自己的邀请码 \
  zz3656/superlotto:latest
```

打开 `http://<NAS-IP>:8848`，**第一个注册的账号自动成为管理员**。全部数据都在挂载的 `./data` 里，备份这一个目录即可。

## 功能

- **开奖**：当前彩种最新一期号码、形态（和值/奇偶/大小/三区/连号）、奖池进度（大乐透 8 亿档 / 双色球 15 亿特别规定门槛）、各奖级单注奖金与注数、快捷验票、下期开奖倒计时、最近 10 期
- **验票**：按**期号**自动套用对应规则版本（大乐透 2026 版 7 级 / 2019 版 9 级 / 2007 版 6 级；双色球 2026 版 6 级 + 特别规定福运奖 / 既往 6 级），固定奖金额已用官方历史数据逐期回归校验
- **选号**：7 种策略（纯随机 / 均衡形态 / 热号 / 冷号 / 遗漏 / 避开上期 / 自定义），排除与必含号码、和值/奇偶/连号/重号约束，逐注给出生成理由；复式与胆拖注数金额实时结算（双色球无追加与蓝球胆码）
- **统计**：频率、遗漏、和值分布、奇偶/大小/三区/连号/重号/尾数，理论值均为**精确组合计算**而非模拟
- **账号**：注册/登录/改密，口令 scrypt 加盐散列，服务端会话；号码按账号与彩种隔离、可改备注/追加/倍数并按状态筛选；管理员可建号、重置密码、升降权限、JSON 备份恢复（含两彩种数据）
- **自动同步**：大乐透开奖日 21:25 / 双色球 21:15 后每 60 秒轮询，拿到结果即停；其余时间 15 分钟兜底

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `APP_PORT` | `8848` | 宿主机映射端口 |
| `REGISTRATION_OPEN` | `true` | 是否允许自助注册；`false` 时只能管理员建号 |
| `REGISTRATION_CODE` | 空 | 非空时注册需填邀请码，挂公网建议设置 |
| `SYNC_INTERVAL_MIN` | `15` | 非开奖时段兜底同步间隔（分钟），`0` 关闭后台同步 |
| `SYNC_FAST_SEC` | `60` | 开奖窗口内的轮询间隔（秒） |
| `SYNC_WAIT_MIN` | `50` | 开奖后等结果的最长分钟数 |
| `TRUST_PROXY` | `false` | 可信反代后设 `true` 才读取 `X-Forwarded-For/Proto` |
| `TZ` | `Asia/Shanghai` | 时区 |

## 链接

- 源码、完整文档、部署说明：<https://github.com/zz3656/superlotto>
- 变更记录：<https://github.com/zz3656/superlotto/blob/main/CHANGELOG.md>
- 问题反馈：<https://github.com/zz3656/superlotto/issues>

## 数据来源

开奖与奖级数据来自中国体彩网官方接口（`webapi.sporttery.cn`，大乐透 gameNo=85）与中国福利彩票官网（`www.cwl.gov.cn`，双色球 name=ssq）。规则依据官方公告与游戏规则。
本镜像内置约 2900 期大乐透 + 2103 期双色球历史数据作为种子，首次启动即可离线使用。
