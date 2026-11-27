# 学习导航

## 当前状态

- 当前阶段：模块层
- 当前学习对象：`src/components/settings/`
- 最近完成：定位 LLM Provider、API Key 和模型的设置入口
- 更新时间：2026-09-07

## 当前学习链路

- 仓库总览
- 当前模块：`src/components/settings/`
- 当前文件：`settings-view.tsx`、`sections/llm-provider-section.tsx`
- 当前函数/类：待选择

## 已完成

- [x] 总体架构
- [x] Settings 模块入口

## 推荐下一步

### 推荐 1
- 目标：`src/components/settings/llm-presets.ts`
- 类型：配置定义
- 原因：这里定义了界面里所有内置 Provider、默认端点和建议模型
- 学完收获：知道应选择哪个 Provider，以及模型 ID 从哪里来

### 推荐 2
- 目标：`src/components/settings/preset-resolver.ts`
- 类型：配置解析
- 原因：用户填写的数据最终通过这里变成请求配置
- 学完收获：理解 Provider、Endpoint、API Key 和模型如何组合生效

### 推荐 3
- 目标：`src/lib/project-store.ts`
- 类型：持久化
- 原因：LLM 设置会按 Provider 自动保存，需要从这里确认存储位置和范围
- 学完收获：知道配置是全局还是项目级，以及如何迁移或排错

## 你可以这样继续问我

- 告诉我 OpenAI、Claude、Ollama 分别怎么填。
- 带我看 `llm-presets.ts` 支持哪些国内 Provider。
- `Chat 模型` 与 `Ingest 模型` 应该选同一个吗？
- API Key 实际保存在哪里？

## 待探索区域

- [ ] `src/` 前端模块
- [ ] `src-tauri/src/` Rust 后端模块
- [ ] `mcp-server/` MCP 集成层
- [ ] `extension/` Chrome 剪藏扩展

## 备注

- 每完成一个学习步骤后更新当前状态、推荐下一步和“你可以这样继续问我”
