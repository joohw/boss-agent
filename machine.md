# Boss 直聘 Agent — 状态机（设计参考）

> **当前实现**：`createBossKernel`（`src/agent/kernel.ts`）使用 **扁平工具集**——所有工具在 `initialState.tools` 中一次性注册，**未**按 XState 状态裁剪可见工具；`resolveTools` 仅为满足 API 的占位。  
> 下表描述的是**推荐操作顺序**与未来若接入 XState 时可对应的状态与事件，便于对照产品与代码。

## 状态一览

| 状态 ID | 说明 |
|---------|------|
| `waitForLogin` | 尚未确认能操作 Boss 沟通页；通常需先调用 `open_chat_list`（会按需连接/启动浏览器并打开 `/web/chat/index`） |
| `chatList` | 已在沟通列表上下文；可拉取候选人列表、进入某一候选人会话 |
| `candidateDetail` | 已打开某一候选人聊天详情（右侧面板）；**仅在此上下文**适合发消息、索取离线简历（工具侧以当前 URL / DOM 为准） |

## 迁移（由工具结果驱动，概念上）

| 事件 | 含义 | 迁出 → 迁入 |
|------|------|-------------|
| `session_logged_in` | `open_chat_list` 完成后，`details.loggedIn === true`（顶栏探测为已登录） | `waitForLogin` → `chatList` |
| `session_not_logged_in` | `open_chat_list` 已完成导航，但未探测到登录（用户需在浏览器内扫码/登录） | `waitForLogin` 自环 |
| `entered_candidate_detail` | 在 **chatList** 下 `open_candidate_chat` 成功 | `chatList` → `candidateDetail` |
| `back_to_chat_list` | 在 **candidateDetail** 下再次执行 `open_chat_list` 且切换成功 | `candidateDetail` → `chatList` |

说明：在 `candidateDetail` 下再次 `open_candidate_chat`（切换另一名候选人）成功时，**不必然**产生新的 `entered_candidate_detail` 事件（仍为会话详情，仅候选人切换）。

## 状态转换示意（Mermaid）

```mermaid
stateDiagram-v2
  [*] --> waitForLogin
  waitForLogin --> chatList: session_logged_in
  waitForLogin --> waitForLogin: session_not_logged_in
  chatList --> candidateDetail: entered_candidate_detail
  candidateDetail --> chatList: back_to_chat_list
```

具体工具名与参数以 `src/tools/` 与 `kernel.ts` 为准。
