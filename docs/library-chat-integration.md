# 法规图书馆：聊天、引用图谱与原文

页面入口：`http://127.0.0.1:5173/#qa`。

## 使用

1. 启动 LLM Wiki 桌面应用，并在其中打开法规知识库。
2. 在 LLM Wiki 的 API 设置中开启本地 HTTP API，配置 API Token。
3. 将相同 Token 放入项目根目录 `.env.local`：`LLM_WIKI_API_TOKEN=...`，然后运行或重启 `npm run dev`。
4. 打开法规图书馆，选择知识库后提问。右侧引用依据随回答更新；点击引用列表或实线图谱节点，在侧栏阅读原文。按 Escape 关闭原文。

本机此次接入已同步 API Token。`.env.local` 已加入 Git 忽略，Token 仅由 Vite 服务端注入，不使用 `VITE_` 前缀，不进入前端产物。

## 功能与范围

- 原生 React 聊天界面，支持流式回答、连续提问、停止、新对话和失败重试。
- 每次回答保留各自的引用；点击“查看第 N 次回答的引用”切换图谱与原文列表。
- 图谱仅用后端实际返回的 `relatedTo`、`outgoingLinks`、`backlinks`，关联范围限制在本次引用。未唯一匹配的 `relatedTo` 显示只读节点；不展开知识库全局图谱。
- 原文通过后端文件权限校验读取。Markdown 安全渲染；其他文本（包括 HTML）按文本显示。当前不预览 PDF/Word 等二进制附件，不自动加载文档图片。
- 会话留在当前页面内存中；刷新、切换到其他页面或切换知识库会清空网页对话，不与桌面聊天记录同步。
- 保持 LLM Wiki 桌面后端运行。当前 Vite 开发与 preview 代理只监听本机；直接发布静态 `dist` 不会提供后端代理。

## 接口与兼容

浏览器请求 `/wiki-api/api/v1`，Vite 转发到 `http://127.0.0.1:19828/api/v1`。仅允许项目/健康读取、聊天/取消及原文读取，并拒绝不同 Origin 的请求。

修复了 LLM Wiki SSE 响应的 `Content-Type` 被 CORS 默认 JSON 头覆盖的问题。为兼容正在运行的旧二进制，Vite 仅在 Chat 响应同时具有 `X-Accel-Buffering: no` 与 `Cache-Control: no-cache, no-transform` 标志时纠正响应头。

## 验证

```bash
npm run build
npx eslint src/components/library src/lib/wiki-api.ts vite.config.ts src/App.tsx
node --experimental-strip-types --test tests/wiki-api.test.ts src/components/library/reference-graph-data.test.mjs
cd llm_wiki/src-tauri
cargo +1.91.0 test --lib --offline sse_response_preserves_stream_content_type_and_cors
```

浏览器检查截图位于 `output/playwright/`。`library-graph-desktop.png`、`library-source-desktop.png` 与 mobile 截图来自隔离的模拟响应交互测试；`library-real-source.png` 来自本机真实知识库。

实际联调已通过：regular 知识库返回真实回答与 5 条引用，引用图谱显示 6 个节点及 5 条关联，点击“医疗知情同意签署规则”节点成功读取原文。代理跨站拦截及构建产物不含 Token 的检查通过。
