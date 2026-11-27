# 模块：settings

## 1. 模块职责

- 这个模块在系统中的作用：提供桌面应用的设置导航，以及 LLM、向量、图片、网络、API/MCP 等配置界面。
- 它处于哪段主流程：用户进入左下角齿轮“设置”后，由 `SettingsView` 选择具体分类；LLM 配置交给 `LlmProviderSection`。
- 为什么值得现在学习：Provider、API Key、模型，以及 Chat/Ingest 的模型路由都在这里配置。

## 2. 模块阅读建议

- 推荐入口文件：`src/components/settings/settings-view.tsx`
- 推荐先看的核心文件：`sections/llm-provider-section.tsx`、`llm-presets.ts`、`preset-resolver.ts`
- 不建议一开始就深挖的辅助文件：各项测试和与当前问题无关的其他设置 section。

## 3. 文件结构

| 文件 | 功能 | 类型 | 是否优先 |
|------|------|------|----------|
| `settings-view.tsx` | 设置页分类导航和 section 装配 | 页面入口 | 是 |
| `sections/llm-provider-section.tsx` | Provider 卡片、API Key、模型、启用开关及测试 | 核心界面 | 是 |
| `llm-presets.ts` | 内置 Provider、默认端点和推荐模型清单 | 配置定义 | 是 |
| `preset-resolver.ts` | 把选中的 preset 和用户配置解析成实际 LLM 配置 | 配置解析 | 次优先 |
| `settings-types.ts` | 设置表单相关类型 | 类型定义 | 否 |

## 4. 关键符号

| 名称 | 类型 | 作用 | 建议何时阅读 |
|------|------|------|--------------|
| `SettingsView` | React 组件 | 显示设置分类，并在选择 `llm` 时加载 LLM 配置界面 | 首先 |
| `LlmProviderSection` | React 组件 | 管理活跃 Provider、任务模型路由和项目级覆盖 | 第二步 |
| `PresetRow` | React 组件 | 展开单个 Provider，编辑 API Key、模型、Endpoint 等 | 第三步 |
| `availableLlmPresets` | 函数 | 合并内置和用户添加的 Provider | 需要理解 Provider 来源时 |

## 5. 建议阅读顺序

1. `settings-view.tsx`：确认入口为左下角齿轮，以及“LLM 模型”分类。
2. `sections/llm-provider-section.tsx`：理解展开、填写、测试、启用及自动保存流程。
3. `llm-presets.ts`：查某个 Provider 的默认端点和推荐模型。
4. `preset-resolver.ts`：继续理解最终请求配置如何形成。

## 6. 你可以这样继续问我

- `llm-presets.ts` 里支持哪些 Provider 和默认模型？
- `PresetRow` 修改 API Key 后保存在哪里？
- `Chat 模型` 和 `Ingest 模型` 应该怎么分配？
- 如何用 `Provider 测试` 验证 OpenAI 或 Ollama 配置？

## 7. 子模块

- [x] `sections/llm-provider-section.tsx`
- [ ] `llm-presets.ts`
- [ ] `preset-resolver.ts`

## 8. 学习进度

- [x] 找到设置入口和 LLM 配置位置
- [ ] 深入 Provider 预设
- [ ] 深入配置持久化
