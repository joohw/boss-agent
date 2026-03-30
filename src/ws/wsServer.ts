import type { BossKernel } from "../agent/kernel.js";
import type { WsClientMessage, WsServerMessage } from "./protocol.js";
import WebSocket, { WebSocketServer } from "ws";

export type BossSessionBridge = {
  getSessionId: () => string;
  applySession: (sessionId: string) => Promise<void>;
};

function snapshotMessage(kernel: BossKernel): WsServerMessage {
  const tools =
    kernel.agent.state.tools?.map((t) => ({
      name: t.name,
      label: t.label,
      description: t.description,
      schema:
        (t as unknown as { schema?: unknown }).schema ??
        (t as unknown as { parameters?: unknown }).parameters ??
        (t as unknown as { inputSchema?: unknown }).inputSchema ??
        (t as unknown as { jsonSchema?: unknown }).jsonSchema,
    })) ?? [];
  return {
    type: "snapshot",
    value: "flat_tools",
    status: "active",
    context: {},
    messages: kernel.agent.state.messages ?? [],
    tools,
  };
}

function safeSend(ws: WebSocket, msg: WsServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

export function attachBossWebSocket(
  wss: WebSocketServer,
  kernel: BossKernel,
  session?: BossSessionBridge
): void {
  const clients = new Set<WebSocket>();

  function broadcast(msg: WsServerMessage): void {
    const s = JSON.stringify(msg);
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(s);
      }
    }
  }

  kernel.agent.subscribe((ev) => {
    broadcast({ type: "agent_event", event: ev });
  });

  let promptBusy = false;

  wss.on("connection", (ws) => {
    clients.add(ws);
    safeSend(ws, {
      type: "welcome",
      protocol: 1,
      ...(session ? { sessionId: session.getSessionId() } : {}),
    });
    safeSend(ws, snapshotMessage(kernel));

    ws.on("message", async (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(raw));
      } catch {
        safeSend(ws, { type: "error", message: "invalid JSON" });
        return;
      }

      const msg = parsed as WsClientMessage;
      if (!msg || typeof msg !== "object" || typeof (msg as { type?: unknown }).type !== "string") {
        safeSend(ws, { type: "error", message: "missing type" });
        return;
      }

      try {
        switch (msg.type) {
          case "ping":
            safeSend(ws, { type: "pong" });
            break;
          case "get_snapshot":
            safeSend(ws, snapshotMessage(kernel));
            break;
          case "resume_session": {
            if (!session) {
              safeSend(ws, { type: "error", message: "resume_session not supported" });
              break;
            }
            const sid = typeof (msg as { sessionId?: unknown }).sessionId === "string"
              ? (msg as { sessionId: string }).sessionId.trim()
              : "";
            if (!sid) {
              safeSend(ws, { type: "error", message: "resume_session.sessionId required" });
              break;
            }
            if (promptBusy) {
              safeSend(ws, { type: "error", message: "请等待当前对话结束后再切换会话" });
              break;
            }
            try {
              await session.applySession(sid);
              broadcast({
                type: "agent_event",
                event: { type: "agent_end", messages: kernel.agent.state.messages },
              });
              broadcast(snapshotMessage(kernel));
            } catch (e) {
              safeSend(ws, {
                type: "error",
                message: e instanceof Error ? e.message : String(e),
              });
            }
            break;
          }
          case "run_tool": {
            const result = await kernel.runManualTool({
              name: msg.name,
              params: msg.params ?? {},
            });
            safeSend(ws, { type: "tool_result", payload: result });
            safeSend(ws, snapshotMessage(kernel));
            break;
          }
          case "prompt":
            if (promptBusy) {
              safeSend(ws, { type: "error", message: "prompt already running" });
              break;
            }
            promptBusy = true;
            void (async () => {
              try {
                await kernel.agent.waitForIdle();
                await kernel.agent.prompt(msg.text);
                broadcast({ type: "prompt_done" });
              } catch (e) {
                broadcast({
                  type: "prompt_error",
                  message: e instanceof Error ? e.message : String(e),
                });
              } finally {
                promptBusy = false;
              }
            })();
            break;
          default:
            safeSend(ws, { type: "error", message: `unknown type: ${(msg as { type: string }).type}` });
        }
      } catch (e) {
        safeSend(ws, {
          type: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      }
    });

    ws.on("close", () => {
      clients.delete(ws);
    });
  });
}
