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

文档站由 Fumadocs 渲染，支持站内搜索与默认主题；`/admin` 使用自建 MDX 编辑器，管理员用 **账号 + 密码** 登录，保存后会通过 GitHub API 提交到 `main`。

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
| `DOCS_ADMIN_USERNAME` | 初始最高管理员账号，默认 `root`，仅在还没有任何管理员账号时生效 |
| `DOCS_ADMIN_PASSWORD` | 初始最高管理员密码，仅在还没有任何管理员账号时生效；创建第一个账号后立即失效 |
| `DOCS_SESSION_SECRET` | 管理后台会话签名密钥（生产环境必填，建议 32 位以上随机串） |
| `DOCS_GITHUB_TOKEN` | 保存文档、读写管理员账号时提交 GitHub 的令牌（也用于触发部署 workflow） |
| `DOCS_GITHUB_REPO` | 文档仓库，默认 `CampusRelay/CampusRelayDocs` |
| `DOCS_GITHUB_BRANCH` | 提交分支，默认 `main` |
| `DOCS_ADMIN_STORE` | 账号存储后端，留空或 `github`（默认，写仓库文件 `data/admins.json`，**内容为密文**）；本地调试可设为 `file` |
| `DOCS_ADMIN_STORE_PATH` | 仅 `DOCS_ADMIN_STORE=file` 时的本地文件路径，默认 `data/admins.json` |
| `DOCS_STORE_KEY` | 仓库内敏感数据的 AES-256-GCM 密钥（base64 的 32 字节随机串）；留空时从 `DOCS_SESSION_SECRET` 派生 |
| `DOCS_RATE_LIMIT_PATH` | 登录失败计数的落盘路径，默认 `/var/lib/campus-relay/docs-admin/login-attempts.json`（**必须在 release 目录之外**，否则每次部署换 release 就清零）；该目录不可写时退回仓库内 `.cache/login-attempts.json` 并打一条告警 |

## 管理后台与管理员权限

`https://docs.orlyn.top/admin` 是文档站自带的后台，登录方式是 **账号 + 密码**，不再使用单一共享密码。

### 两级管理员

| 角色 | 说明 |
| :--- | :--- |
| **超级管理员**（`super`） | 拥有全部权限，可创建、修改、删除任何管理员；系统里至少保留一名，不能被降级或删除 |
| **普通管理员**（`admin`） | 只拥有被明确授予的权限，可被超管或其他有权限的普通管理员管理 |

### 权限清单

| 权限 | 能做什么 |
| :--- | :--- |
| `docs.edit` | 新建、修改、删除 `content/docs` 下的文档并发布 |
| `admin.manage` | 查看管理员列表，创建与停用普通管理员 |
| `admin.grant` | 修改管理员权限、重置密码、启用或停用账号 |

授予规则（服务端强制校验，前端隐藏按钮只是辅助）：

- 超级管理员隐含全部权限。
- 普通管理员只能授予 **自己已持有** 的权限子集，无法通过造人给自己提权。
- 不能修改或停用超级管理员，不能修改自己的权限 / 状态 / 密码，也不能删除自己。
- 不能操作权限高于自己的账号（例如只有 `admin.manage` 的账号无法给他人加 `admin.grant`）。

### 账号与密码安全

- 密码使用 Node 内置 `scrypt`（N=16384、r=8、p=1、64 字节输出，每账号独立随机 salt）加盐哈希，且 **整份 `data/admins.json` 在提交前用 AES-256-GCM 加密**，公开仓库里只有密文，没有可直接离线爆破的哈希。
- 密码策略：至少 10 位，必须同时包含字母和数字，不允许空格。
- 会话令牌为 `v2.<payload>.<HMAC-SHA256>`，payload 含账号、`sessionVersion` 与过期时间；改密码、停用账号都会让 `sessionVersion` 自增，旧会话 **立即失效**。
- 生产环境 Cookie 名为 `__Host-campusrelay_docs_admin`，`Secure` + `SameSite=Strict` + `Path=/`、不带 `Domain`，前端脚本无法读取。
- 登录限流按三个维度同时计数，任何一维触发都返回 `429` 并锁定 15 分钟：同一 IP + 账号 5 次、同一账号跨 IP 10 次、同一 IP 打不同账号 20 次。计数落盘到 `.cache/login-attempts.json`，服务重启 / 重新部署不会清零；登录成功时清掉本账号的失败记录，并从 IP 维度里扣掉本账号贡献的次数，避免同一出口 IP 的历史失败连累无辜账号。
- 账号不存在时返回的错误与密码错误一致，不泄露账号是否存在。

### 首次启用（bootstrap）

1. 服务器环境变量里设置 `DOCS_SESSION_SECRET`、`DOCS_GITHUB_TOKEN`，以及临时的 `DOCS_ADMIN_USERNAME` / `DOCS_ADMIN_PASSWORD`。
2. 用这组临时账号登录 `/admin`，页面会提示「还没有正式管理员账号」，打开右上角「管理员」。
3. 创建第一个账号（建议用户名 `root`）：创建成功后该账号自动成为 **超级管理员**，当前会话直接切换到这个新账号，临时密码随即失效。
4. 之后所有账号都在「管理员」面板里维护：新建时勾选权限、改权限时勾选保留项、停用 / 删除即刻生效。

### 账号数据存在哪

管理员账号存放在仓库文件 `data/admins.json`，通过 GitHub Contents API 读写并带 SHA 乐观锁。文件内容是密文包装（`{ format: "sealed-v1", iv, tag, data }`，AES-256-GCM + 环境变量密钥），公开仓库和提交历史里都看不到账号哈希明文；旧版本留下的明文文件仍能读取，下一次写入会自动转成密文：

- 每次创建 / 改权限 / 停用都会在文档仓库产生一次提交，随后按正常部署流程上线。
- 两台机器同时修改时，后提交的一方会收到「管理员配置已被其他会话更新，请刷新后重试」，不会互相覆盖。
- 本地开发可设 `DOCS_ADMIN_STORE=file`（配合 `DOCS_ADMIN_STORE_PATH`）改用本地文件，避免污染仓库。

## 部署

- 推送到 `main`（或手动运行）会触发本仓库的 `Trigger Docs Deploy` workflow，通过 `DOCS_GITHUB_TOKEN` 调用 CampusRelayServer 仓库的 `Deploy Docs Site` workflow。
- `CampusRelayServer/.github/workflows/deploy-docs.yml` 会检出本仓库最新 `main`、安装依赖并执行 `npm run build`，把 standalone 产物传到服务器，再执行 `deploy/activate-docs.sh` 切换发布版本并验证 `https://docs.orlyn.top`。
- 实际部署所需的 Secrets 在 CampusRelayServer 的 Actions 配置中：`DOCS_ADMIN_USERNAME`、`DOCS_ADMIN_PASSWORD`（两者只用于初始化第一个管理员）、`DOCS_SESSION_SECRET`、`DOCS_GITHUB_TOKEN`、`SSH_PRIVATE_KEY`。
- 站点运行环境写入服务器 `/etc/campus-relay/docs-site.env`（600 权限），不会进入 Git。
