# boss-zhipin-agent

使用 **joo-agent-core**（`package.json` 中 `file:../joo-agent-core`）与 Puppeteer（CDP）操作 Boss 直聘沟通页的招聘助手。默认通过 WebSocket 提供调试界面；可选 Electron 壳。

## 要求

- Node.js **≥ 20**

## 常用命令

| 命令 | 说明 |
|------|------|
| `npm run dev` | 开发：热重载 HTTP + WS 服务（默认不预连浏览器） |
| `npm run build` | 编译 TypeScript 到 `dist/` |
| `npm start` | 运行 `dist/server.js` |
| `npm run electron` | 构建后以 Electron 启动（内嵌服务见 `BOSS_ELECTRON_EMBED_SERVER`） |

HTTP 默认端口 **8787**，可通过环境变量 `BOSS_WS_PORT` 修改。

## 工具一览（Agent）

浏览器相关工具依赖宿主注入的 `getPage` / `getBrowser` / `ensureBrowserSession` / `acquireBrowser`（见 `createBossKernel`）。**第一步**应调用 **`open_chat_list`**：若尚未连接浏览器会先连接或启动，再导航到沟通列表页 `https://www.zhipin.com/web/chat/index`，并同步会话主标签（`setSessionPage`）。

| 工具名 | 作用 |
|--------|------|
| `open_chat_list` | 连接浏览器并打开沟通列表页 |
| `get_candidate_list` | 读取当前列表中的候选人（含未读角标解析） |
| `open_candidate_chat` | 按姓名进入会话并抓取历史消息摘要 |
| `send_chat_message` | 发送消息；`alsoRequestResume` 时在发送成功并等待 1.5s 后执行「求简历」 |
| `request_offline_resume` | 单独发起索取离线简历 |
| `list_open_positions` | 读取本仓库 `jd/` 下所有 `.md` / `.MD` 岗位说明 |

## 目录与配置

- **`jd/`**：本地岗位 JD（Markdown），供 `list_open_positions` 使用；可通过 `createBossKernel({ jdDir })` 覆盖路径。
- **状态机说明（设计参考）**：见 [machine.md](./machine.md)。
- **协作与 Puppeteer 约定**：见 [AGENTS.md](./AGENTS.md)。

## 环境变量（节选）

| 变量 | 作用 |
|------|------|
| `BOSS_WS_PORT` | HTTP/WebSocket 端口（默认 `8787`） |
| `BOSS_SESSION_DIR` | 会话文件目录（默认项目下 `.boss-sessions/`），每会话对应一个 JSON 文件 |
| `BOSS_SESSION_ID` | 固定会话 id（仅含字母数字 `._-`）；不设则读取同目录下 `.active`，若无则新建 UUID 并写入 `.active` |
| `BOSS_BROWSER_AUTO_CONNECT` | 为 `true` 时服务启动即尝试连接浏览器（`npm run dev` 下仍不预连） |
| `BOSS_BROWSER_DISABLE_JS` | 为 `true` 时 `open_chat_list` 对页面关闭 JS（调试极少用） |
| `BOSS_BROWSER_WS_ENDPOINT` / `BOSS_BROWSER_URL` 等 | 见 `src/browser/cdpBrowser.ts`，用于连接或启动 Chrome |

会话内容（`systemPrompt` + `messages`）由 joo-agent-core 在消息结束与工具执行结束时自动写入磁盘；进程退出前会再尝试 `saveSession` 一次。

调试页（`devui.html`）会把当前会话 id 存到浏览器 **`localStorage` 键 `boss_session_id`**，下次打开同一域名会优先恢复该会话（通过 WebSocket `resume_session` 与服务器对齐）。**Shift+N** 会生成新 id 并切换为空会话。

## 许可

私有项目（`"private": true`）。
