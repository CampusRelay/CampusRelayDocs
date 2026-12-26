# CampusRelay 文档中心

CampusRelay 文档中心，基于 **Next.js 16 + React 19 + Fumadocs + MDXEditor**。

- 文档站：<https://docs.orlyn.top>
- 管理后台：<https://docs.orlyn.top/admin>
- 教程源码：`content/docs/`
- 相关仓库：[CampusRelayServer](https://github.com/CampusRelay/CampusRelayServer)、[CampusRelayWeb](https://github.com/CampusRelay/CampusRelayWeb)、[CampusRelayClient](https://github.com/CampusRelay/CampusRelayClient)

## 文档内容

- `content/docs/Web/`：网页端使用指南（快速开始、注册、学校管理员、服务器管理员）
- `content/docs/Client/`：教室客户端指南（首次配置与连接、日常使用与设置）
- `content/docs/contact_info.mdx`：联系方式

文档站由 Fumadocs 渲染，支持站内搜索与默认主题；`/admin` 使用自建 MDX 编辑器，管理员通过 `DOCS_ADMIN_PASSWORD` 登录，保存后会通过 GitHub API 提交到 `main`。

## 本地开发

需要 Node.js 22 LTS 或更高版本、npm：

```powershell
npm ci
npm run dev
```

打开 <http://localhost:3000>。其他脚本：

```powershell
npm run build        # Next.js 生产构建
npm run types:check  # next typegen + tsc --noEmit
npm run start        # 本地运行生产构建
```

环境变量参考 `.env.example`：

| 变量 | 说明 |
| :--- | :--- |
| `DOCS_ADMIN_PASSWORD` | 管理后台登录密码 |
| `DOCS_SESSION_SECRET` | 管理后台会话签名密钥 |
| `DOCS_GITHUB_TOKEN` | 保存文档时提交 GitHub 的令牌（也用于触发部署 workflow） |
| `DOCS_GITHUB_REPO` | 文档仓库，默认 `CampusRelay/CampusRelayDocs` |
| `DOCS_GITHUB_BRANCH` | 提交分支，默认 `main` |

## 部署

- 推送到 `main`（或手动运行）会触发本仓库的 `Trigger Docs Deploy` workflow，通过 `DOCS_GITHUB_TOKEN` 调用 CampusRelayServer 仓库的 `Deploy Docs Site` workflow。
- `CampusRelayServer/.github/workflows/deploy-docs.yml` 会检出本仓库最新 `main`、安装依赖并执行 `npm run build`，把 standalone 产物传到服务器，再执行 `deploy/activate-docs.sh` 切换发布版本并验证 `https://docs.orlyn.top`。
- 实际部署所需的 Secrets 在 CampusRelayServer 的 Actions 配置中：`DOCS_ADMIN_PASSWORD`、`DOCS_SESSION_SECRET`、`DOCS_GITHUB_TOKEN`、`SSH_PRIVATE_KEY`。
- 站点运行环境写入服务器 `/etc/campus-relay/docs-site.env`（600 权限），不会进入 Git。
