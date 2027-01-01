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
| `DOCS_OAUTH_CLIENT_ID` | CampusRelay 主站分配的 OAuth 客户端 ID；留空即不开启主站登录（登录页不显示入口） |
| `DOCS_OAUTH_CLIENT_SECRET` | 机密客户端的 secret；不配则按 public client + PKCE 走 |
| `DOCS_OAUTH_ISSUER` | 主站地址，默认 `https://cr.orlyn.top` |
| `DOCS_OAUTH_SCOPE` | 申请的 scope，默认 `openid profile.read` |
| `DOCS_OAUTH_REDIRECT_URI` | 固定回跳地址，默认按请求 Host 推导为 `https://<站点域名>/api/admin/oauth/callback`；配了必须与主站登记的完全一致 |
| `DOCS_PUBLIC_URL` | 站点对外地址，默认按反代带来的 `X-Forwarded-Host/Proto` 推导 |
| `DOCS_RATE_LIMIT_PATH` | 登录失败计数的落盘路径，默认 `/var/lib/campus-relay/docs-admin/login-attempts.json`（**必须在 release 目录之外**，否则每次部署换 release 就清零）；该目录不可写时退回仓库内 `.cache/login-attempts.json` 并打一条告警 |

## 管理后台与管理员权限

`https://docs.orlyn.top/admin` 是文档站自带的后台，登录方式是 **账号 + 密码**，不再使用单一共享密码。

### 三种角色

| 角色 | 说明 |
| :--- | :--- |
| **超级管理员**（`super`） | 拥有全部权限，可创建、修改、删除任何账号；系统里至少保留一名，不能被降级或删除 |
| **普通管理员**（`admin`） | 只拥有被明确授予的权限，可直接发布文档；可被超管或其他有权限的管理员管理 |
| **普通成员**（`member`） | 权限固定为「提交修改」：可以新建 / 修改 / 删除文档，但改动进入审核队列，管理员通过后才发布 |

### 权限清单

| 权限 | 能做什么 |
| :--- | :--- |
| `docs.edit` | 新建、修改、删除 `content/docs` 下的文档并 **直接发布** |
| `docs.submit` | 新建、修改、删除文档，但改动进入 **待审核队列** 等管理员审核 |
| `docs.rollback` | 查看文档历史版本，把文档恢复到任意一版（生成一条新提交，不改写历史） |
| `review.approve` | 查看待审核改动、通过或驳回并填写审核意见 |
| `audit.view` | 查看登录、发布、回滚、账号变更等操作记录 |
| `admin.manage` | 查看账号列表，创建与停用普通管理员、普通成员 |
| `admin.grant` | 修改账号角色与权限、重置密码、启用或停用账号 |

新建普通管理员时的默认能力是 `docs.edit` + `docs.rollback`（能改文档、能回滚，但碰不到账号）。

授予规则（服务端强制校验，前端隐藏按钮只是辅助）：

- 超级管理员隐含全部权限。
- 普通管理员只能授予 **自己已持有** 的权限子集，无法通过造人给自己提权。
- 不能修改或停用超级管理员，不能修改自己的权限 / 状态 / 密码，也不能删除自己。
- 不能操作权限高于自己的账号（例如只有 `admin.manage` 的账号无法给他人加 `admin.grant`）。
- 管理普通成员只看等级：普通管理员不需要自己也有 `docs.submit` 就能管成员。

### 普通成员与改动审核

普通成员不能直接改线上文档，改动走一条审核链：

1. 成员在 `/admin` 里编辑文档，按钮是 **「提交待审核」**（删除则是「申请删除」）。
2. 提交内容加密写入仓库 `data/reviews.json` 队列，状态 `pending`，此时 **线上文档不受影响**。
3. 有 `review.approve` 的管理员在右上角 **「审核」** 里看到队列：可以看逐行改动对比，写审核意见，选择 **通过并发布** 或 **驳回**。
4. 通过时服务端把「文档内容」与「审核状态」放进 **同一个提交**（Git Data API 的 blob/tree/commit，非强制更新分支），要么都生效、要么都不生效；随后按正常流程自动构建部署。驳回只记录意见，成员在「我的提交」里能看到。

审核环节的硬规则：

- 通过需要 `review.approve` + `docs.edit`（通过等于直接发布，必须能改文档）；只有 `review.approve` 的账号可以审核但会被拒绝发布。
- **不能审核自己提交的改动**，避免自审自过。
- 通过前会比对当前文档 sha 与提交时记录的 `baseSha`：不一致说明这期间别人改过这篇文档，接口返回 `409` 要求基于最新版本重新提交，不会静默覆盖别人的修改。
- 同一作者对同一路径只能有一条 pending，避免重复提交；待审核期间可以自己 **撤回**，撤回后状态变 `withdrawn`，可以重新提交。
- 通过时以仓库 **当前** 内容为准：文件已不存在会提示驳回，新建动作发现同名文件会拒绝，避免覆盖别人刚改的内容。
- 队列只保留最近 200 条（`data/reviews.json`），历史审核记录随文件提交一起留在 Git 历史里。
- 成员仍然可以 **读** 全部文档（`/api/admin/pages` 的 GET 对 `docs.edit` / `docs.submit` / `review.approve` 开放），只是不能直接写。

### 版本历史与回滚

后台不用另建版本库：每次保存本来就落成 `main` 上的一次提交，所以历史和 GitHub 的 File history 是同一份。

- 打开一篇文档后点 **「历史」**，列出这篇文档的提交记录（sha、提交信息、作者、时间，可跳转到 GitHub 查看）。
- 点某条记录会取 **那一版的内容快照**，和当前内容做逐行对比，写清「将去掉几行、写回几行」。
- 点 **「恢复到这一版」**：服务端把旧内容写回 `main`，生成一条 **新的提交**（提交信息形如 `docs: restore content/docs/xxx.mdx to a1b2c3d by 用户名`），旧历史保持不动——和 GitHub 的 revert 一致，不 force push、不改写过去。
- 需要 `docs.rollback` 才能恢复；只有 `docs.edit` 的账号可以查看历史但不能点恢复。
- 文档被删除后依然能查历史（路径的提交记录还在），恢复时会重新创建该文件。

### 操作审计

- 登录成功、连续失败（第 3 次起）与被锁定、退出、新建 / 发布 / 删除 / 回滚文档、创建 / 修改 / 删除账号、修改自己密码，都会写一条审计记录。
- 记录写入数据分支 `admin-data` 上的 `data/audit.json`（`{ version: 1, entries: [...] }`），用 Contents API + SHA 乐观锁，保留最近 500 条。
- **不记录来源 IP**：仓库是公开的，提交历史会永久保留，写进去等于公开管理员的网络位置；限流需要 IP 时只在内存 / 本地计数文件里用。
- 后台右上角 **「审计」**（需 `audit.view`）可按「文档 / 账号 / 登录」分组筛选、按账号或路径搜索；每条显示时间、操作者与角色、动作、对象、说明与成功/失败状态。
- 审计是旁路：写入失败不会影响业务动作本身（最多重试一次后放弃）。登录失败只在同一「账号 + IP」第 3 次起记录；账号被锁定只在 **刚好进入锁定** 的那一次写 `login.blocked`，锁定期间的后续请求不再重复提交，避免被人刷接口把仓库写满。
- 审计内容加密：整份 `data/audit.json` 走 AES-256-GCM（AAD 为 `audit`），`admin-data` 分支里只有密文。账号名、操作对象、审核备注在公开仓库不再可读——`audit.view` 只限制后台接口，管不住 GitHub 上直接读文件。
- 审计日志写在独立数据分支 `admin-data`（可用 `DOCS_AUDIT_BRANCH` 改），不进 `main`：登录、退出这类高频动作不会触发生成站点构建，也不会混进文档的提交历史。首次写入时如果分支不存在，会用 `main` 的 HEAD 自动建一条。
- 双重保险：`Trigger Docs Deploy` 加了 `paths-ignore: data/**, .cache/**`，即使 `main` 上只有账号或审核队列这类数据变更（它们在 `data/` 下），也不会触发一次站点部署。

### 账号与密码安全

- 密码使用 Node 内置 `scrypt`（N=16384、r=8、p=1、64 字节输出，每账号独立随机 salt）加盐哈希，且 **整份 `data/admins.json` 在提交前用 AES-256-GCM 加密**，公开仓库里只有密文，没有可直接离线爆破的哈希。
- 密码策略：至少 10 位，必须同时包含字母和数字，不允许空格。
- 会话令牌为 `v2.<payload>.<HMAC-SHA256>`，payload 含账号、`sessionVersion` 与过期时间；改密码、停用账号都会让 `sessionVersion` 自增，旧会话 **立即失效**。
- 生产环境 Cookie 名为 `__Host-campusrelay_docs_admin`，`Secure` + `SameSite=Strict` + `Path=/`、不带 `Domain`，前端脚本无法读取。
- 登录限流按三个维度同时计数，任何一维触发都返回 `429` 并锁定 15 分钟：同一 IP + 账号 5 次、同一账号跨 IP 10 次、同一 IP 打不同账号 20 次。计数落盘到 `.cache/login-attempts.json`，服务重启 / 重新部署不会清零；登录成功时清掉本账号的失败记录，并从 IP 维度里扣掉本账号贡献的次数，避免同一出口 IP 的历史失败连累无辜账号。
- 账号不存在时返回的错误与密码错误一致，不泄露账号是否存在。
- 改角色（如普通成员升为普通管理员）不会踢会话，但权限按新角色 **即时重算**，仍在登录的页面刷新后即生效。

### 主站登录（OAuth 单点登录）

文档站可以作为 OAuth 客户端，直接让 CampusRelay 主站（`cr.orlyn.top`）来证明「你是谁」，不用再记一套文档站密码。

**流程**：登录页点「使用 CampusRelay 主站登录」→ 跳到主站 `/oauth/authorize`（授权码 + PKCE(S256)，`state` 放 HttpOnly cookie）→ 主站带 `code` 回到 `/api/admin/oauth/callback` → 服务端换令牌、读 `/oauth/userinfo` → 找绑定的文档站账号 → 下发本站会话 Cookie。

**账号绑定规则**

1. 账号的 `ssoSubject` 与主站 `sub` 相同 → 直接登录（仍要求账号是启用状态）。
2. 没有绑定关系 → **不自动建号，也不靠同名账号自动认领**：跳回登录页显示「绑定文档站账号」，用户输入已有的文档站账号 + 密码，校验通过后把这个账号的 `ssoSubject` 写成主站 `sub`，随后直接登录。
3. 账号已绑到别的主站账号 → 拒绝，提示超级管理员先解除绑定。
4. 文档站还没有这个账号 → 先让超级管理员在「成员」里创建，再回来绑定。主站的学校角色不映射成文档站权限。

绑定校验与密码登录共用同一套限流（账号+IP 5 次、账号跨 IP 10 次、IP 20 次，锁 15 分钟），待绑定状态用 `DOCS_SESSION_SECRET` 做 HMAC 签名放进 10 分钟有效的 HttpOnly cookie，客户端无法伪造。

**在主站侧登记客户端**（由主站平台管理员完成）

```bash
# 1) 拿域名校验 token（docs.orlyn.top 是自有域名，也可以让最高管理员 skip_domain_check 跳过）
curl -X POST https://cr.orlyn.top/oauth/domain-token \
  -H "Authorization: Bearer <平台管理员 access token>" \
  -H "Content-Type: application/json" \
  -d '{"domain":"docs.orlyn.top"}'

# 2) 把返回的 token 放到 https://docs.orlyn.top/.well-known/campusrelay-oauth-verify.txt
#    （放到仓库 public/.well-known/ 下即可随站点一起发布）

# 3) 登记客户端
curl -X POST https://cr.orlyn.top/oauth/clients \
  -H "Authorization: Bearer <平台管理员 access token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"CampusRelay Docs 管理后台","client_type":"confidential","redirect_uris":["https://docs.orlyn.top/api/admin/oauth/callback"],"allowed_scopes":["openid","profile.read"],"description":"文档站后台单点登录"}'
```

返回的 `client_id` / `client_secret` 填进本站的 `DOCS_OAUTH_CLIENT_ID` / `DOCS_OAUTH_CLIENT_SECRET`，再重启服务即可；不配 secret 也能用（public client，强制 PKCE），但生产建议用机密客户端。

**安全取舍**

- 回跳地址必须与登记值逐字符一致，主站侧不匹配直接报错、不做任何跳转。
- `state` 只存在 HttpOnly + `SameSite=Lax` 的临时 cookie 里，10 分钟有效，用过即清；不匹配就拒绝。
- SSO 登录同样写审计（`login.sso`），带主站账号名、学校名、是否首次绑定。
- 密码登录保留不变：主站不可用、或账号绑了独立密码时仍能登录。

### 首次启用（bootstrap）

1. 服务器环境变量里设置 `DOCS_SESSION_SECRET`、`DOCS_GITHUB_TOKEN`，以及临时的 `DOCS_ADMIN_USERNAME` / `DOCS_ADMIN_PASSWORD`。
2. 用这组临时账号登录 `/admin`，页面会提示「还没有正式管理员账号」，打开右上角「成员」。
3. 创建第一个账号（建议用户名 `root`）：创建成功后该账号自动成为 **超级管理员**，当前会话直接切换到这个新账号，临时密码随即失效。
4. 之后所有账号都在「成员」面板里维护：新建时选「普通管理员（勾权限）」或「普通成员（只能提交审核）」，改角色 / 权限、停用、删除都即刻生效。

### 账号数据存在哪

管理员账号存放在仓库文件 `data/admins.json`，通过 GitHub Contents API 读写并带 SHA 乐观锁。文件内容是密文包装（`{ format: "sealed-v1", iv, tag, data }`，AES-256-GCM + 环境变量密钥），公开仓库和提交历史里都看不到账号哈希明文；旧版本留下的明文文件仍能读取，下一次写入会自动转成密文：

- 每次创建 / 改权限 / 停用都会在文档仓库产生一次提交，随后按正常部署流程上线。
- 两台机器同时修改时，后提交的一方会收到「管理员配置已被其他会话更新，请刷新后重试」，不会互相覆盖。
审计日志存放在仓库文件 `data/audit.json`（`{ version: 1, entries: [...] }`），同样带 SHA 乐观锁，保留最近 500 条；本地调试时 `DOCS_ADMIN_STORE=file` 会把 `admins.json`、`audit.json` 一起放到 `DOCS_ADMIN_STORE_PATH` 所在目录。

- 本地开发可设 `DOCS_ADMIN_STORE=file`（配合 `DOCS_ADMIN_STORE_PATH`）改用本地文件，避免污染仓库。

改动审核队列存放在仓库文件 `data/reviews.json`（`{ version: 1, items: [...] }`），读写方式与账号相同（GitHub Contents API + SHA 乐观锁），每条记录包含路径、动作、正文、提交人、状态、审核人与审核意见。

队列里带着**未发布的文档正文**、作者和审核意见，所以整份文件与账号数据一样用 AES-256-GCM 加密（AAD 为 `reviews`），公开仓库里只有密文；缺密钥时拒绝写入，历史明文仍可读、下次写入自动转密文。

## 部署

- 推送到 `main`（或手动运行）会触发本仓库的 `Trigger Docs Deploy` workflow，通过 `DOCS_GITHUB_TOKEN` 调用 CampusRelayServer 仓库的 `Deploy Docs Site` workflow。
- `CampusRelayServer/.github/workflows/deploy-docs.yml` 会检出本仓库最新 `main`、安装依赖并执行 `npm run build`，把 standalone 产物传到服务器，再执行 `deploy/activate-docs.sh` 切换发布版本并验证 `https://docs.orlyn.top`。
- 实际部署所需的 Secrets 在 CampusRelayServer 的 Actions 配置中：`DOCS_ADMIN_USERNAME`、`DOCS_ADMIN_PASSWORD`（两者只用于初始化第一个管理员）、`DOCS_SESSION_SECRET`、`DOCS_GITHUB_TOKEN`、`SSH_PRIVATE_KEY`。
- 站点运行环境写入服务器 `/etc/campus-relay/docs-site.env`（600 权限），不会进入 Git。
