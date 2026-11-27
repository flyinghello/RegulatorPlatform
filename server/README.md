# Business API (M1 foundation)

Run locally after creating an isolated Python environment:

```sh
python -m pip install -r server/requirements.txt
uvicorn server.app.main:app --reload --port 8000
```

The API reads the project `.env` for local development (production must inject
the same values through its secret manager). Configure `FEISHU_APP_ID`,
`FEISHU_APP_SECRET`, `APP_PUBLIC_BASE_URL`, and an exact `FEISHU_REDIRECT_URI`
registered in the Feishu application. `FEISHU_ALLOWED_TENANTS` is optional:
when blank, the app's configured Feishu availability scope is the organization
boundary; when configured, it adds a server-side tenant allowlist. Login starts at:

```text
GET /api/v1/auth/feishu/login?return_to=/#/learning
```

It creates a short-lived, single-use OAuth `state` bound to an HttpOnly browser
cookie; callback exchanges the authorization code server-side, reads the Feishu
identity, validates `tenant_key`, maps `(provider, app, tenant, open_id)` to a
stable internal user, and creates a revocable HttpOnly platform session. Feishu
access tokens are not persisted. `return_to` accepts only this application's
origin/path. OAuth and sessions require shared storage when deploying multiple
instances; SQLite is for local development only.

`FEISHU_BOOTSTRAP_SYSTEM_ADMIN_OPEN_ID` and
`FEISHU_BOOTSTRAP_SYSTEM_ADMIN_TENANT` may designate one exact initial system
administrator. Alternatively, `FEISHU_BOOTSTRAP_SYSTEM_ADMIN_EMAIL` grants the
system administrator role when Feishu's authenticated user-info response returns
an exact matching `email` or `enterprise_email`. Configure the corresponding
email permission in the Feishu app; a missing email never grants access. The
configured tenant allowlist, if any, is still checked first. Without a bootstrap
match, the first successful login remains a regular user.

`APP_ENV=development` exposes an explicitly labelled mock-login endpoint for
API tests only. It is rejected in production.

The current implementation persists only the M1 identity/course/progress
foundation in SQLite. PostgreSQL, object storage, worker jobs, real OAuth and
the remaining P0 domains are deployment work, not implied by this local API.

## 平台学习助手

系统管理员在后台“AI 配置”中设置 OpenAI 兼容模型地址、模型名和通用 API Key；密钥写入服务端配置表，不通过学习者接口返回，学习者不需要个人密钥。生产环境应限制数据库文件访问并使用密钥管理。模型供应商必须提供 HTTPS 地址。学习助手仅接收当前用户问题和页面标识，历史消息从服务端读取，浏览器无法提交角色、系统提示词或模型配置。

助手仅用于平台导航、操作说明和已发布资源定位。服务端会拒绝明显越界、违法低俗和提示词注入请求；模型提示词再次限制回答范围。模型回答限制为 400 字，单次问题限 600 字，只发送最多 8 条历史消息和每类最多 4 个已发布资源标题。不发送法规正文、管理员数据或其他用户记录。生成式模型的语义判断不能保证百分之百拦截，涉及法规结论时以原文为准。

学习助手不施加每日调用额度。服务端仍在 SQLite 中保护服务：默认单用户每 10 分钟 6 次、同时最多 4 次模型请求，且单用户仅允许 1 次进行中的请求。请求总时限 30 秒，模型输出另有限定；失败请求同样计入短窗口频率限制。可通过 `.env.example` 中的 `ASSISTANT_*` 环境变量调节。过期中的请求会自动释放并发占位。生产环境多实例运行时应使用共享事务数据库，不能各实例独立使用 SQLite。

## 法规 AI 后台任务

问答、私有补充总结和管理员批量总结持久化到 `ai_jobs`，关闭页面后由独立进程继续执行。与 API 使用相同数据库、上传目录和服务端配置启动：

```sh
AI_JOB_WORKER_ENABLED=true python -m server.app.ai_worker
```

默认常驻轮询；追加 `--once` 只执行一个任务。未显式开启时 worker 不启动。任务使用 SQLite 租约，进程异常退出后的超时任务标为失败，用户可重试；取消后禁止提交迟到结果。

兼容恢复前的全文分析：原 `library_book_summaries` 表、`GET /library/books/{id}/summary`、流式问答及证据接口保持不变。新公共任务产物保存在独立 `library_ai_book_summaries`，私有总结及多文件问答结果写回原有个人总结和聊天记录表。`GET /ai-jobs` 按当前用户恢复任务；公共总结任务可供拥有资料访问权限的其他用户复用，私有任务仅本人可见。批次只为新建任务安排执行顺序，复用任务保留最初的排队顺序，避免相反选择顺序造成循环等待。

## 直播预约提醒

预约成功后，系统会为该用户写入一条“开播前 10 分钟”的待提醒记录。启用飞书机器人后，使用平台 Cron 每分钟运行一次：

```sh
FEISHU_REMINDER_ENABLED=true python -m server.app.reminder_worker
```

生产环境请将以下变量放入密钥管理服务：`FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_REMINDER_ENABLED=true`；可选的 `FEISHU_REMINDER_LEAD_SECONDS` 默认是 `600`。机器人需已启用并拥有向已授权用户发送消息的权限。Worker 通过用户登录时保存的 Feishu `open_id` 发送含“进入直播”按钮的卡片；令牌只保存在进程内，发送记录和失败原因保存在 `live_reminders`，不会保存令牌或 `open_id`。
