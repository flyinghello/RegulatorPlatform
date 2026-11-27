# 小精灵动作接口

从 `src/components/assistant-controller.ts` 导入 `assistantController`。这是前端 TypeScript 接口，不是 HTTP 接口。无需操作组件内部状态。当前支持飞行和眨眼；课程播放与提问由业务页面控制。

| 方法 | 行为 |
| --- | --- |
| `flyTo({ x, y }, { signal? })` | 转身、飞到目标、转回正面后完成 |
| `playAction('wink', { signal? })` | 眨眼完整播放一次后完成 |
| `setAutonomous(false)` | 停止随机动作，保留显式命令 |
| `setAutonomous(true)` | 恢复随机待机、眨眼、飞行 |
| `getAutonomous()` | 获取随机行为开关 |
| `cancel()` | 取消当前动作、恢复站姿；不改变随机行为开关 |

坐标是视口 CSS 像素，指向精灵按钮左上角，自动限制在屏幕内（10px边距）。不是文档滚动坐标。目标元素可通过 `getBoundingClientRect()` 获取位置。非有限坐标返回 `cancelled / invalid-target`。

动作返回 `Promise<ActionResult>`：

- `completed`：动作完成，才可以继续下一步业务。
- `cancelled`：被替换、主动取消、AbortSignal、拖动、方向键、视口变化或卸载中断；`reason`说明原因。
- `unavailable`：精灵未挂载、资源未就绪或加载失败。

最新命令替换旧命令，不排队。指令执行时随机行为不会抢占；悬停不会阻止显式命令，后台页面暂停计时。开启减少动态效果时飞行直接到达、眨眼跳过，仍返回完成。无精灵的管理页面立即返回 unavailable。

## 课程复习编排示例

以下是接入示例，不会自动触发复习。现有 `PlayerPage` 使用原生 video；接入时通过 React ref 获取播放器，另实现问题界面。一个课程页面只运行一个复习流程；重复触发先取消并等待旧流程结束，避免自主开关恢复顺序冲突。

```ts
import { assistantController as assistant } from '../components/assistant-controller'

async function runReview(
  video: HTMLVideoElement,
  point: { x: number; y: number },
  showQuestions: (signal: AbortSignal) => Promise<void>,
  signal: AbortSignal,
) {
  if (signal.aborted) return
  const previousAutonomous = assistant.getAutonomous()
  assistant.setAutonomous(false)
  try {
    const arrival = await assistant.flyTo(point, { signal })
    if (arrival.status !== 'completed' || signal.aborted) return
    video.pause()
    await showQuestions(signal)
    // 是否继续播放由用户或业务决定；不要擅自恢复原本已暂停的视频。
  } finally {
    assistant.setAutonomous(previousAutonomous)
  }
}

const controller = new AbortController()
// runReview(videoRef.current!, target, showQuestions, controller.signal)
// 在课程切换、组件卸载、退出复习时调用 controller.abort()。
```

精灵跨普通页面保持挂载，因此业务必须在课程切换/页面卸载时主动 abort；问题界面也必须响应 signal。课程半程触发需去重，并区分拖动进度条与真实学习进度，留待课程功能实现。

## 验证

`node --test tests/assistant-controller.test.mjs` 覆盖无驱动、非法坐标、命令替换、过期回调、AbortSignal清理、卸载结算和自主开关。另运行项目构建与修改文件 ESLint。
