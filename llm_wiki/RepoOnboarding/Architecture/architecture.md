# 项目架构总览

## 1. 项目基本信息

| 项目 | 内容 |
|------|------|
| 名称 | LLM Wiki 0.6.11 |
| 定位 | 把本地资料持续摄入为可检索、可关联、可聊天的个人 Wiki 的跨平台桌面应用 |
| 技术栈 | Tauri 2 / Rust 1.88+；React 19 / TypeScript / Vite；Zustand；LanceDB；Node.js MCP Server |
| 构建方式 | npm 管理前端和 MCP Server，Cargo/Tauri 构建桌面端；开发入口为 `npm run tauri dev` |

## 2. 目录结构分析

| 目录 | 功能 | 类型 | 依赖关系 |
|------|------|------|----------|
| `src/` | React 桌面界面、状态、命令封装和前端业务流程 | 前端应用 | 通过 Tauri IPC 调用 `src-tauri/`；由 `src/main.tsx` 启动 |
| `src-tauri/` | 本地文件、文档解析、搜索、Agent、HTTP API 等桌面后端能力 | Rust/Tauri 后端 | 为 `src/` 提供命令；使用 LanceDB、解析器及网络客户端 |
| `mcp-server/` | 把运行中的桌面应用本地 API 暴露为 MCP 工具 | Node.js/TypeScript 集成层 | 调用 `127.0.0.1:19828/api/v1`，不直接扫描 Wiki 文件夹 |
| `extension/` | 将 Chrome 当前网页剪藏进 LLM Wiki | 浏览器扩展 | 依赖运行中的 LLM Wiki 接收网页内容 |
| `assets/` | README 截图和架构示意图 | 文档资源 | 被各语言 README 引用 |
| `scripts/` | 开发、诊断类脚本 | 辅助工具 | 按需使用，尚未深入 |
| `plans/` | 项目设计计划 | 设计文档 | 记录特定功能方案，尚未深入 |
| `README*.md` | 产品说明、安装及快速开始 | 入口文档 | 面向用户和开发者 |

## 3. 模块关系

1. 用户在 `src/` 界面创建知识库项目、配置 LLM，并导入文档。
2. `src-tauri/` 解析资料，把原始文件放在 `raw/sources/`，再驱动 LLM 生成 `wiki/` 页面、索引和知识图谱。
3. 聊天、搜索、图谱和审核界面读取同一套项目数据；可选 LanceDB 提供向量检索。
4. 本地 HTTP API 把上述能力限制在 `127.0.0.1:19828`；`mcp-server/` 再将其适配给 Codex、Claude Code 等 MCP 客户端。
5. `extension/` 是额外采集入口，把网页内容发送给运行中的桌面应用。

典型使用链路：创建项目 → 设置 LLM → 导入资料 → 等待摄入 → 聊天/搜索/图谱浏览 → 审核与 Lint。

## 4. 当前解析状态

- [x] 已解析：仓库根目录、`README_CN.md`、顶层 `package.json`、`src-tauri/Cargo.toml`、`mcp-server/package.json` 与 `mcp-server/README.md`
- [ ] TODO：`src/` 前端主流程
- [ ] TODO：`src-tauri/src/` 后端摄入、Agent、搜索与 API 实现
- [ ] TODO：`mcp-server/src/` 工具注册和请求流程
- [ ] TODO：`extension/` 网页剪藏流程
