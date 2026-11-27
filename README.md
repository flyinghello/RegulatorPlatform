# KIKI法规空间 · 临床法规学习平台

面向临床研究与法规事务从业者的法规学习平台。把分散的 ICH、EMA、NMPA 等法规原文整理成可检索、可阅读、可考核的学习内容，并提供 AI 助手辅助理解条款。

## 功能

- **法规图书馆** — 法规 PDF 在线阅读、全文检索、条款定位
- **学习地图** — 按主题组织学习路径，逐步推进
- **学习记录** — 记录学习进度与掌握情况
- **考核评估** — 针对法规条文的练习与测验
- **AI 学习助手** — 基于知识库的问答，回答附带原文引用
- **飞书登录** — 通过飞书 OAuth 完成身份认证

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | React 19 · TypeScript · Vite 8 · Semi UI · ECharts |
| 后端 | Python · FastAPI · Uvicorn |
| 数据库 | PostgreSQL + pgvector |
| 文档处理 | pdf.js（前端）· pypdf / pdfplumber（后端） |
| 集成 | 飞书开放平台 · LLM Wiki · 火山引擎语音 |

## 目录结构

```
├── src/                  前端源码
│   ├── components/       通用组件（library、ui）
│   ├── features/         业务模块（auth、learning、records、assessment）
│   ├── lib/              工具与 API 封装
│   ├── navigation/       路由与导航
│   └── styles/           全局样式与设计令牌
├── server/
│   ├── app/              后端应用（main.py 为入口）
│   └── tests/            后端测试
├── public/assets/        UI 静态资源
├── docs/                 设计文档与说明
├── openspec/             需求与规格说明
├── data/                 法规原文与处理产物（不入库）
├── llm_wiki/             LLM Wiki 桌面客户端（独立子项目）
└── openspec-source/      OpenSpec 上游仓库（submodule）
```

## 本地运行

### 前置要求

- Node.js 20+
- Python 3.11+
- Docker（用于运行 PostgreSQL）
- PostgreSQL 容器需安装 pgvector 扩展

### 1. 启动数据库

```powershell
docker start regulatory-platform-pg
```

数据库监听 `127.0.0.1:55432`，连接串写入 `.env.postgres.local`（本文件不入库）。

### 2. 配置环境变量

```powershell
Copy-Item .env.example .env
```

按需填写 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`LLM_WIKI_API_TOKEN` 等。**这些值一旦填写就属于机密信息，不要提交到仓库。**

### 3. 安装依赖

```powershell
npm install
python -m pip install -r server/requirements.txt
```

### 4. 构建前端

```powershell
npm run build
```

### 5. 启动后端

```powershell
python -m dotenv -f .env run -- python -m dotenv -f .env.postgres.local run -- python -m uvicorn server.app.main:app --host 127.0.0.1 --port 10001
```

### 6. 启动后台任务（可选）

用于处理 AI 队列任务，不启动时页面可正常访问，但异步 AI 任务不会执行：

```powershell
$env:AI_JOB_WORKER_ENABLED = 'true'
python -m dotenv -f .env.postgres.local run -- python -m server.app.ai_worker
```

访问 **http://127.0.0.1:10001/** 即可使用。健康检查：`GET /api/v1/health`。

### 前端开发模式

需要热更新时改用 Vite 开发服务器，会把 `/api` 代理到后端：

```powershell
npm run dev
```

默认地址 `http://localhost:5173`。

## 可用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动 Vite 开发服务器 |
| `npm run build` | 类型检查并构建前端 |
| `npm run preview` | 预览构建产物 |
| `npm run lint` | 运行 ESLint |

## 环境变量

完整清单见 `.env.example`，主要分组：

- **应用** — `APP_ENV`、`APP_DATABASE_PATH`、`APP_PUBLIC_BASE_URL`
- **飞书** — `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_REDIRECT_URI`、`FEISHU_ALLOWED_TENANTS`
- **LLM Wiki** — `LLM_WIKI_BASE_URL`、`LLM_WIKI_API_TOKEN`、`LLM_WIKI_PROJECT_ID`
- **助手额度** — `ASSISTANT_*` 系列，服务端会二次限制在安全范围内
- **语音** — `VOLCENGINE_*` 系列
- **文档分析预算** — `LIBRARY_AI_*` 系列

## 数据与安全

本仓库**不包含**以下内容，`.gitignore` 已拦截：

- 法规原文 PDF 及 OCR 处理产物（`data/`、`output/`）
- 数据库文件与向量索引（`*.db`、`*.sqlite`）
- 真实凭据（`.env`、`*.pem`、`*.key`、凭据类 JSON）
- 上传文件、日志、构建产物

克隆后 `data/` 为空，需自行导入法规原文才能使用图书馆功能。企业内部的受试者资料请按本单位数据使用要求处理，不要提交到任何仓库。

## 相关文档

- [本机部署说明](DEPLOYMENT.md)
- [LLM Wiki 桌面客户端](llm_wiki/README_CN.md)

## 许可

未指定许可证。仅供内部学习与研究使用。
