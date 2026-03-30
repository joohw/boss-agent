/**
 * Electron 主进程：打开窗口加载本仓库 HTTP 服务提供的 devui（与浏览器访问同一 URL）。
 *
 * - 打包/一键启动：先 spawn `node dist/server.js`，等服务就绪再 loadURL。
 * - 开发：终端 1 运行 `npm run dev`；终端 2 运行 `npm run electron:dev`（不内嵌 server，只连已有端口）。
 */
import { spawn } from "node:child_process";
import http from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, Menu, ipcMain } from "electron";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, "..");

const PORT = Number(process.env.BOSS_WS_PORT ?? "8787");
const HOST = process.env.BOSS_ELECTRON_HOST ?? "127.0.0.1";
const baseUrl = `http://${HOST}:${PORT}/`;
const EXPANDED_WIDTH = Number(process.env.BOSS_ELECTRON_WIDTH_EXPANDED ?? "680");
const COLLAPSED_WIDTH = Number(process.env.BOSS_ELECTRON_WIDTH_COLLAPSED ?? "520");
const WINDOW_HEIGHT = Number(process.env.BOSS_ELECTRON_HEIGHT ?? "840");
const TOPBAR_COLOR = process.env.BOSS_ELECTRON_TOPBAR_COLOR ?? "#21262D";

/** 轮询直到 HTTP 可连（避免额外依赖 wait-on） */
function waitForHttpReady(url, timeoutMs = 120_000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 500) {
          resolve();
          return;
        }
        retry();
      });
      req.on("error", retry);
      req.setTimeout(2000, () => {
        req.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() - start > timeoutMs) {
        reject(new Error(`timeout waiting for ${url}`));
        return;
      }
      setTimeout(tick, 200);
    };
    tick();
  });
}

let serverChild = null;

function startEmbeddedServer() {
  const serverJs = join(rootDir, "dist", "server.js");
  serverChild = spawn(process.execPath, [serverJs], {
    cwd: rootDir,
    stdio: "inherit",
    env: {
      ...process.env,
      BOSS_WS_PORT: String(PORT),
      ELECTRON_RUN_AS_NODE: "1",
    },
  });
  serverChild.on("exit", (code, signal) => {
    serverChild = null;
    if (code !== 0 && code != null) {
      console.error(`[electron] server exited code=${code} signal=${signal}`);
    }
  });
}

function killEmbeddedServer() {
  if (!serverChild) return;
  try {
    serverChild.kill("SIGTERM");
  } catch {
    /* ignore */
  }
  serverChild = null;
}

function createWindow() {
  const win = new BrowserWindow({
    width: EXPANDED_WIDTH,
    height: WINDOW_HEIGHT,
    minWidth: COLLAPSED_WIDTH,
    resizable: false,
    backgroundColor: TOPBAR_COLOR,
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: TOPBAR_COLOR,
      symbolColor: "#c9d1d9",
      height: 34,
    },
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(__dirname, "preload.mjs"),
    },
  });
  win.setMenuBarVisibility(false);
  win.once("ready-to-show", () => win.show());
  void win.loadURL(baseUrl);
  if (process.env.ELECTRON_OPEN_DEVTOOLS === "1") {
    win.webContents.openDevTools({ mode: "detach" });
  }
}

const embedServer =
  process.env.BOSS_ELECTRON_EMBED_SERVER === "1" ||
  process.env.BOSS_ELECTRON_EMBED_SERVER === "true";

app.whenReady().then(async () => {
  try {
    Menu.setApplicationMenu(null);
    ipcMain.handle("ui:set-aside-collapsed", (_event, collapsed) => {
      const target = collapsed ? COLLAPSED_WIDTH : EXPANDED_WIDTH;
      const win = BrowserWindow.fromWebContents(_event.sender);
      if (!win || win.isDestroyed()) return false;
      const [currentW, currentH] = win.getSize();
      if (currentW !== target) {
        win.setSize(target, currentH, true);
      }
      return true;
    });
    if (embedServer) {
      startEmbeddedServer();
    }
    await waitForHttpReady(baseUrl);
    createWindow();
  } catch (e) {
    console.error("[electron]", e);
    killEmbeddedServer();
    app.exit(1);
  }
});

app.on("window-all-closed", () => {
  killEmbeddedServer();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  killEmbeddedServer();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
