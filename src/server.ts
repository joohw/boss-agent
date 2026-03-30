import "dotenv/config";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { cwd } from "node:process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import type { AgentSessionData } from "joo-agent-core";
import {
  disconnectBrowserSession,
  ensureAndGetBrowser,
  ensureBrowserSession,
  getBrowserRef,
  getPageRef,
} from "./browser/bossBrowserSession.js";
import { createBossKernel } from "./agent/kernel.js";
import { assertSafeSessionId, createFileSessionStore } from "./session/fileSessionStore.js";
import { attachBossWebSocket } from "./ws/wsServer.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, "..", "public");

const PORT = Number(process.env.BOSS_WS_PORT ?? "8787");

/** npm run dev 时先尝试结束占用该端口的进程，避免 EADDRINUSE */
if (process.env.npm_lifecycle_event === "dev") {
  try {
    const { default: killPort } = await import("kill-port");
    await killPort(PORT);
  } catch {
    /* 端口空闲或 kill 失败时忽略 */
  }
}

/**
 * `open_chat_list` 通过 {@link ensureBrowserSession} 在需要时连接或重连浏览器并进入沟通页；
 * 其它工具复用 `getPage` / `getBrowser`，若尚未初始化则提示先执行 `open_chat_list`。
 * 默认不预连接浏览器（可用 `BOSS_BROWSER_AUTO_CONNECT=true` 开启启动即连接）。
 * `npm run dev` 始终不预连接，避免每次热重载都弹出 Chrome；`npm start` 仍尊重 `BOSS_BROWSER_AUTO_CONNECT`。
 */
const shouldAutoBrowser =
  process.env.npm_lifecycle_event !== "dev" &&
  (process.env.BOSS_BROWSER_AUTO_CONNECT === "true" ||
    process.env.BOSS_BROWSER_AUTO_CONNECT === "1");

if (shouldAutoBrowser) {
  try {
    await ensureBrowserSession();
  } catch (e) {
    console.error(
      "[boss-zhipin-agent] 未能启动/连接浏览器（WebSocket 仍可用；首次工具调用时会重试）：",
      e instanceof Error ? e.message : e
    );
  }
} else {
  console.error(
    process.env.npm_lifecycle_event === "dev"
      ? "[boss-zhipin-agent] dev 不预连接浏览器；仅 open_chat_list 会按需 launch/connect。"
      : "[boss-zhipin-agent] 未预连接浏览器（默认行为）；仅 open_chat_list 会按需 launch/connect。"
  );
}

const sessionDir = process.env.BOSS_SESSION_DIR?.trim() || join(cwd(), ".boss-sessions");
const sessionStore = createFileSessionStore(sessionDir);

async function resolveInitialSessionId(): Promise<string> {
  const env = process.env.BOSS_SESSION_ID?.trim();
  if (env) {
    assertSafeSessionId(env);
    return env;
  }
  const activePath = join(sessionDir, ".active");
  try {
    const line = (await readFile(activePath, "utf8")).trim().split(/\r?\n/u)[0];
    if (line) {
      assertSafeSessionId(line);
      return line;
    }
  } catch {
    /* missing */
  }
  const id = randomUUID();
  await mkdir(sessionDir, { recursive: true });
  await writeFile(activePath, `${id}\n`, "utf8");
  return id;
}

const initialSessionId = await resolveInitialSessionId();

const kernel = await createBossKernel({
  getPage: () => getPageRef(),
  getBrowser: () => getBrowserRef(),
  ensureBrowserSession,
  acquireBrowser: ensureAndGetBrowser,
  sessionStore,
  sessionId: initialSessionId,
});

let activeSessionId = initialSessionId;
const defaultSystemPrompt = kernel.agent.state.systemPrompt;

kernel.saveSession = async () => {
  const data: AgentSessionData = {
    version: 1,
    sessionId: activeSessionId,
    updatedAt: Date.now(),
    messages: kernel.agent.state.messages,
    systemPrompt: kernel.agent.state.systemPrompt,
  };
  await sessionStore.save(activeSessionId, data);
  await writeFile(join(sessionDir, ".active"), `${activeSessionId}\n`, "utf8");
};

async function applySession(nextId: string): Promise<void> {
  assertSafeSessionId(nextId);
  if (nextId === activeSessionId) {
    return;
  }
  const data = await sessionStore.load(nextId);
  activeSessionId = nextId;
  kernel.agent.sessionId = nextId;
  if (data) {
    kernel.agent.setSystemPrompt(data.systemPrompt ?? defaultSystemPrompt);
    kernel.agent.replaceMessages(data.messages);
  } else {
    kernel.agent.setSystemPrompt(defaultSystemPrompt);
    kernel.agent.replaceMessages([]);
  }
  await writeFile(join(sessionDir, ".active"), `${nextId}\n`, "utf8");
  await kernel.saveSession!();
}

console.error(`[boss-zhipin-agent] session dir: ${sessionDir}`);
console.error(`[boss-zhipin-agent] session id: ${activeSessionId}`);

const server = createServer((req, res) => {
  if (req.url === "/" || req.url === "/index.html") {
    try {
      const html = readFileSync(join(publicDir, "devui.html"), "utf-8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    } catch {
      res.writeHead(404);
      res.end("devui.html not found");
    }
    return;
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ server, path: "/ws" });
attachBossWebSocket(wss, kernel, {
  getSessionId: () => activeSessionId,
  applySession,
});

let shuttingDown = false;
let listenErrorHandled = false;

function onListenError(err: NodeJS.ErrnoException): void {
  if (listenErrorHandled) return;
  listenErrorHandled = true;
  if (err.code === "EADDRINUSE") {
    console.error(
      `[boss-zhipin-agent] port ${PORT} is still in use. Set BOSS_WS_PORT or stop the other process.`
    );
  } else {
    console.error("[boss-zhipin-agent] listen error:", err);
  }
  process.exit(1);
}

server.once("error", onListenError);
wss.once("error", onListenError);

function shutdown(reason: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.error(`[boss-zhipin-agent] shutting down (${reason})…`);
  void kernel.saveSession?.().catch(() => {});
  for (const ws of wss.clients) {
    try {
      ws.close(1001, "server shutdown");
    } catch {
      /* ignore */
    }
  }
  wss.close((wssErr) => {
    if (wssErr) console.error("[boss-zhipin-agent] wss close:", wssErr);
    const closeHttp = (): void => {
      server.close((closeErr) => {
        if (closeErr) console.error("[boss-zhipin-agent] http close:", closeErr);
        process.exit(0);
      });
    };
    void disconnectBrowserSession()
      .catch(() => {})
      .finally(() => {
        closeHttp();
      });
  });
}

function installShutdownHandlers(): void {
  const onSignal = (sig: NodeJS.Signals) => {
    shutdown(sig);
  };
  process.once("SIGINT", () => onSignal("SIGINT"));
  process.once("SIGTERM", () => onSignal("SIGTERM"));
}

installShutdownHandlers();

server.listen(PORT, () => {
  console.error(`[boss-zhipin-agent] http://127.0.0.1:${PORT}/`);
  console.error(`[boss-zhipin-agent] WebSocket ws://127.0.0.1:${PORT}/ws`);
});
