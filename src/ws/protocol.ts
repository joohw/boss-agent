/** WebSocket JSON 消息（客户端 → 服务端） */
export type WsClientMessage =
  | { type: "get_snapshot" }
  | { type: "run_tool"; name: string; params?: unknown }
  | { type: "prompt"; text: string }
  | { type: "ping" }
  /** 切换到指定会话 id（须符合存储安全字符）；从磁盘加载或新建空会话 */
  | { type: "resume_session"; sessionId: string };

/** WebSocket JSON 消息（服务端 → 客户端） */
export type WsServerMessage =
  | { type: "welcome"; protocol: 1; sessionId?: string }
  | { type: "pong" }
  | { type: "error"; message: string }
  | {
      type: "snapshot";
      value: unknown;
      status: string;
      context: unknown;
      /** 当前会话消息（与 agent.state.messages 一致，用于刷新页面后恢复左侧对话） */
      messages: unknown[];
      /** 当前状态下可调用的工具（来自 agent.state.tools） */
      tools: { name: string; label: string; description: string; schema?: unknown }[];
    }
  | { type: "state_change"; from: unknown; to: unknown }
  | { type: "tool_result"; payload: unknown }
  | { type: "agent_event"; event: unknown }
  | { type: "prompt_done" }
  | { type: "prompt_error"; message: string };
