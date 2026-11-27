# LLM Wiki 启动与使用指南（macOS）

LLM Wiki 是一个桌面知识库应用：导入文档后，由模型生成带来源引用的 Wiki 页面，再通过聊天、搜索和知识图谱学习资料。本指南针对当前本地项目及临床法规学习场景。

## 1. 日常启动

已经完成环境安装和 npm 依赖安装时，在终端执行：

```bash
cd /path/to/RegulatoryPlatform/llm_wiki
source "$HOME/.cargo/env"
npm run tauri dev
```

等待自动弹出 **LLM Wiki 桌面窗口**。首次启动需要下载和编译 Rust 依赖，耗时取决于网络与机器性能。终端通常会先显示 Vite 地址，然后才完成 Rust 编译。

不要仅凭 `http://localhost:1420` 可以访问就认为启动完成。普通浏览器不具备 Tauri 的本地文件和目录选择能力；请在自动弹出的桌面窗口中操作。

开发运行期间保持终端任务运行。停止时在终端按 `Ctrl+C`。以后启动无需重复安装依赖。

## 2. 首次安装环境

以下步骤只在缺少对应工具时执行。复制代码块中的命令即可，不要复制终端的 `%` 提示符；逐步执行，出现错误时先处理错误。

### 检查现有工具

```bash
node --version
npm --version
rustc --version
cargo --version
protoc --version
xcode-select -p
```

本地曾确认 Node.js 24 可用。**当前依赖要求 Rust 至少 1.91.0**：虽然 Cargo.toml 原先声明 1.88，但 Lance 4.0.0 / LanceDB 0.27.2 的实际要求更高，不能继续锁定 1.88。

工具版本可用不代表 Rust 项目依赖已全部下载；Cargo 会在首次构建时补充下载。

### 安装缺少的基础工具

下列 Homebrew 命令假定本机已安装 Homebrew。缺少 Node.js 或 Protobuf 时分别执行：

```bash
brew install node@24
brew install protobuf
```

如已安装 Node.js 但终端找不到它，按 Homebrew 安装结束时的提示配置 PATH。

若 `xcode-select -p` 报错，执行以下命令并完成系统弹窗中的安装：

```bash
xcode-select --install
```

### 安装或升级 Rust

若尚未安装 rustup，使用 [Rust 官方安装程序](https://rust-lang.org/tools/install/)：

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

按提示选择默认安装。完成后，在当前终端加载环境并为此项目选择 1.91.0：

```bash
source "$HOME/.cargo/env"
cd /path/to/RegulatoryPlatform/llm_wiki
rustup toolchain install 1.91.0
rustup override set 1.91.0
rustc --version
cargo --version
```

已经安装 rustup 时，跳过安装脚本，直接执行上面的工具链安装与选择命令。目录级 override 只影响该目录及其子目录。

### 安装项目依赖并构建 MCP

```bash
cd /path/to/RegulatoryPlatform/llm_wiki
npm ci
npm --prefix mcp-server ci
npm run mcp:build
npm run tauri dev
```

`npm ci` 按 lockfile 安装，会重建对应的 node_modules，适合首次安装或需要恢复依赖时使用。之前 npm 安装与 MCP 构建已经成功的情况下，直接执行日常启动命令即可。

## 3. 下载超时的启动方式

如果持续出现 `Timeout was reached`，且几分钟没有 `Downloaded` 或 `Compiling` 进展，可以按 `Ctrl+C` 后重试：

```bash
cd /path/to/RegulatoryPlatform/llm_wiki
source "$HOME/.cargo/env"
CARGO_HTTP_TIMEOUT=600 CARGO_HTTP_LOW_SPEED_LIMIT=1 CARGO_NET_RETRY=10 npm run tauri dev
```

这些参数只放宽本次 Cargo 下载的超时与重试限制，不保证解决网络不可达问题。已完成的下载和构建缓存会保留，不需要删除 target 或重装 npm 依赖。持续失败时检查网络或代理，并保留末尾完整错误信息。

## 4. 第一次进入应用

首页点击 **新建项目**。建议填写：

| 字段 | 建议 |
| --- | --- |
| 项目名称 | clinical-regulatory-learning |
| AI 输出语言 | 中文 |
| 父目录 | 选择一个已存在的数据目录，例如 Documents |
| 模板 | 通用 |

程序会在父目录下创建与项目名称同名的子目录。名称、语言和父目录都填写后，“创建”按钮才可点击。模板卡片点击后只是选中，还需点击右下角“创建”。

“打开项目”用于打开已创建的知识库根目录，该目录至少需要有 `schema.md` 和 `wiki/`。源码目录 RegulatoryPlatform 或 llm_wiki 不会自动成为知识库，也不会自动与现有学习平台集成。

若新建页面的目录选择按钮无法使用，可以手动输入父目录的绝对路径；但创建操作仍需要在正常运行的桌面窗口中执行。

## 5. 配置模型、API Key 和 Base URL

1. 点击左下角齿轮“设置”，进入“LLM 模型”。
2. 点击所需 Provider 名称或箭头，展开配置。
3. 填写 API 密钥和服务支持的准确模型 ID。
4. 需要自定义 Base URL 时，点击“添加自定义 Provider”，选择接口协议，并填写 **Endpoint**，例如 `https://your-api.example.com/v1`。实际地址与协议以服务商提供的信息为准。
5. 使用“测试连接”或“测试功能”验证，然后打开 Provider 右侧的启用开关，确认显示“活跃”。测试会向模型服务发出请求。

LLM 配置自动保存。内置 OpenAI 卡片没有直接显示 Endpoint 输入框，需要改地址时使用自定义 Provider。

刚开始可将 Chat 模型和 Ingest 模型都保持为“使用当前活跃模型”。Ollama、Claude Code CLI 和 Codex CLI 不显示 API Key 输入框，分别依赖本地服务或 CLI 登录状态。

## 6. 临床法规学习的使用流程

建议使用“通用”模板，它提供实体、概念、来源、对比、问题和综合分析等基础类型。“阅读”模板主要面向书籍人物和情节；“研究”模板侧重假设及研究发现。

1. 编辑知识库中的 `purpose.md`，明确学习目标与范围。
2. 在“原始资料”导入少量公开法规 PDF、Word 或 Markdown，先验证解析与生成效果。
3. 在活动面板等待摄入完成，查看生成的资料摘要和知识页面。
4. 通过聊天提问，点击引用核对原文。
5. 将有价值的回答保存到 Wiki，处理“审核”项，并定期运行 Lint 检查结构。
6. 新增或修订资料后继续导入；官网新版本不会默认被持续追踪。

可在 `purpose.md` 中使用以下目标描述：

> 建立临床试验法规学习知识库，支持条款查询、概念理解、版本比较和学习笔记。每个结论保留来源；记录发布机构、适用地区、发布日期、生效日期和版本状态。区分原文要求、解释与推断；资料未覆盖的问题明确标注，不把旧版条款自动视为现行要求。

首次提问示例：

> 仅根据已导入资料，整理知情同意相关要求，列出来源文件、条款或页码，以及需要进一步核对的问题。

使用远程模型时，相关资料内容会发送到配置的服务。先用公开资料验证流程；公司内部或受试者相关资料按本单位的数据使用要求处理。

## 7. 常见问题

### 缺少 PDFium 库

如果构建报 `Library not found: pdfium/libpdfium.dylib`，需要补回原仓库的原生 PDF 库。当前 Apple Silicon（arm64）机器使用 `src-tauri/pdfium/libpdfium.dylib`；Intel 机器需要对应的 x86_64 文件，不能混用。本机已补入 arm64 库及原仓库 `SHA256SUMS` 清单。

在项目根目录验证本机文件：

```bash
file src-tauri/pdfium/libpdfium.dylib
awk '$2 == "src-tauri/pdfium/libpdfium.dylib"' src-tauri/pdfium/SHA256SUMS | shasum -a 256 -c
```

校验通过后重新执行 `npm run tauri dev`。这只补齐原生库，并不代表后续全部编译已经验证成功。

| 现象 | 原因与处理 |
| --- | --- |
| `command not found: rustup` / 找不到 cargo | 安装 Rust 后执行 `source "$HOME/.cargo/env"`，再检查版本。 |
| `rustc 1.88.0 is not supported` | 按上文安装 1.91.0，并在项目目录设置 override；若新依赖要求更高版本，以实际错误为准。 |
| `Cannot read properties of undefined (reading 'invoke')` | 通常是普通浏览器中缺少 Tauri 运行时。等待桌面编译完成，在自动弹出的应用窗口操作；若原生窗口也报错，需进一步检查日志。 |
| 点击“创建”无反应或按钮灰色 | 检查名称、AI 输出语言和父目录是否填写完整，以及是否显示错误信息。 |
| `Directory already exists` | 新建项目的目标目录已存在；使用新名称，或打开已有的有效 Wiki 项目。 |
| `missing schema.md` / `missing wiki/ directory` | 选择的不是知识库根目录；首次使用请新建项目。 |
| `protoc` 找不到 | 执行 `brew install protobuf`，再检查 `protoc --version`。 |
| npm deprecated / vulnerabilities 警告 | 与 Cargo 缺失或网络超时不是同一问题；另行审计依赖，不要为了启动直接执行 `npm audit fix --force`。 |
| `zsh: command not found: #` | 将注释行当作命令粘贴了；只复制本指南代码块中的命令。 |

## 8. 构建可安装的桌面版本

开发版启动成功后，可以构建安装包：

```bash
cd /path/to/RegulatoryPlatform/llm_wiki
source "$HOME/.cargo/env"
npm run tauri build
```

默认输出目录为 `src-tauri/target/release/bundle/`，实际产物路径以终端输出为准。安装生成的应用后，可从 macOS“应用程序”启动，无需每次运行开发命令。构建会执行前端与 MCP 构建步骤，可能仍需联网下载依赖。

更多功能见 [中文项目说明](README_CN.md)，外部客户端接入见 [MCP Server 文档](mcp-server/README.md)。
