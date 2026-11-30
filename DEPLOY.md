# CFSM-GDD 部署说明

CF-Server-Monitor 的个人修改版（基于上游 2.8.8 Beta1，分支 `gdd-custom` 上的改动）。
改动内容：App 访问口令（可绕过登录的人机验证）、购买链接（`aff_link`）字段保留、
favicon、部署配置。本仓库不含任何服务器数据，适合从零部署一个新的探针服务。

## 架构

- **Worker（后端+面板）**：本仓库，`src/index.js` 入口，数据存 Cloudflare D1，
  实时指标走 Durable Objects。首次请求时自动建表，无需手动导库。
- **Agent（被监控的服务器）**：面板里复制一键安装命令，在服务器上安装后上报到
  `https://<你的 Worker 域名>/update`。
- **主题**：面板默认主题是上游自带款；另有配套主题项目
  [CFSM-Theme-LuminaPlus-GDD](https://github.com/vxwei/CFSM-Theme-LuminaPlus-GDD)，
  在面板「设置 → 主题地址」填 `https://github.com/vxwei/CFSM-Theme-LuminaPlus-GDD/tree/main/dist` 即可换上。

## 手动部署

前置：Node.js 18+、一个 Cloudflare 账户、`npx wrangler login` 已登录。

```bash
# 1. 克隆并安装依赖
git clone https://github.com/vxwei/CFSM-GDD.git
cd CFSM-GDD
npm install

# 2. 建 D1 数据库（名字固定 server-monitor-db）
npx wrangler d1 create server-monitor-db
# 把输出的 database_id 填进 wrangler.toml 的 [[d1_databases]] 一节

# 3. 设上报密钥（同时也是初始管理员密码，改成随机强密钥）
npx wrangler secret put API_SECRET

# 4. 构建前端并部署
npm run build:frontend
npx wrangler deploy
```

部署后打开 Worker 的域名（或绑定的自定义域），用 `API_SECRET` 的值登录管理后台，
再按面板提示在各台服务器上装 Agent。

也可以把 `wrangler.deploy.example.toml` 复制为 `wrangler.deploy.toml` 后填值，
用 `npx wrangler deploy --config wrangler.deploy.toml` 部署。

## GitHub Actions 自动部署

仓库 Secrets 里填好以下几项，推到 `main` 分支即自动部署（见
`.github/workflows/deploy.yml`）：

| Secret | 说明 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | 有 Workers/D1 编辑权限的 API Token |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 账户 ID |
| `D1_DATABASE_ID` | 上一步建好的 D1 数据库 ID |
| `API_SECRET` | Agent 上报密钥（初始管理员密码） |
| `API_USER_NAME` | 管理员用户名 |
| `CORS_ALLOWED_ORIGINS` | 允许跨域的来源，多个用逗号分隔 |

## 测试

```bash
npm test
```

## 说明

- 本项目不含服务器数据：服务器列表、IP、流量记录、密钥都不会入库，
  新部署后在面板里重新添加服务器即可。
- 上游项目：[huilang-me/CF-Server-Monitor](https://github.com/huilang-me/CF-Server-Monitor)。
