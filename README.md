# CampusRelay 文档中心

Next.js + Fumadocs + 自建 /admin 编辑器。

- 文档站：https://docs.orlyn.top
- 教程源码：content/docs/
- 管理后台：https://docs.orlyn.top/admin

管理员通过环境变量 DOCS_ADMIN_PASSWORD 登录；保存后由 API 提交 GitHub main，GitHub Actions 自动构建并部署到服务器。

必需 Secrets：DOCS_ADMIN_PASSWORD、DOCS_SESSION_SECRET、DOCS_GITHUB_TOKEN。复用已有 SSH_HOST 相关 secrets 进行服务器部署。
