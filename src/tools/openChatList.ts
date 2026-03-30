import { Type } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import type { Browser, Page } from "puppeteer-core";
import { BOSS_CHAT_INDEX_URL, probeLoggedInFromPage } from "./loginShared.js";

export type OpenChatListDetails = {
  switched: boolean;
  url?: string;
  /** 与 checking_login 同源：顶栏是否像已登录 */
  loggedIn?: boolean | null;
  reason?: "no_page" | "ok" | "navigation_error" | "no_browser";
};

export type OpenChatListToolDeps = {
  getPage?: () => Page | null | undefined;
  getBrowser?: () => Browser | null | undefined;
  ensureBrowserSession?: () => Promise<void>;
  acquireBrowser?: () => Promise<Browser | null>;
  /** 选中用于导航的标签后写回会话，供其它工具 `getPage` 一致 */
  setSessionPage?: (page: Page) => void;
};

const DEFAULT_CHAT_LIST_URL = BOSS_CHAT_INDEX_URL;
const SHOULD_DISABLE_JS =
  process.env.BOSS_BROWSER_DISABLE_JS === "true" || process.env.BOSS_BROWSER_DISABLE_JS === "1";

async function pickExistingPage(browser: Browser): Promise<Page | null> {
  const pages = (await browser.pages()).filter((p) => !p.isClosed());
  if (pages.length === 0) return null;

  const urls = await Promise.all(
    pages.map((p) => {
      try {
        return p.url();
      } catch {
        return "";
      }
    })
  );

  const zhipin = pages.find((p, i) => {
    const u = urls[i] ?? "";
    return u.length > 0 && u !== "about:blank" && u.includes("zhipin.com");
  });
  if (zhipin) return zhipin;

  const nonBlank = pages.find((p, i) => {
    const u = urls[i] ?? "";
    return u.length > 0 && u !== "about:blank";
  });
  return nonBlank ?? null;
}

export function createOpenChatListTool(deps: OpenChatListToolDeps = {}): AgentTool {
  return {
    name: "open_chat_list",
    label: "打开聊天页",
    description:
      "连接或复用浏览器，进入 Boss 沟通列表页（/web/chat/index）。若尚未启动浏览器会先连接/启动。未登录时可在该页完成登录。",
    parameters: Type.Object({}),
    execute: async (_toolCallId, _params, _signal) => {
      console.error("[boss-zhipin-agent] open_chat_list called");
      let browser: Browser | null = null;
      try {
        browser = deps.acquireBrowser
          ? await deps.acquireBrowser()
          : await (async () => {
              await deps.ensureBrowserSession?.();
              return deps.getBrowser?.() ?? null;
            })();
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return {
          content: [{ type: "text", text: `连接浏览器失败：${msg}` }],
          details: { switched: false, reason: "no_browser" } satisfies OpenChatListDetails,
        };
      }

      if (!browser) {
        return {
          content: [
            {
              type: "text",
              text: "无法获取浏览器实例（未配置 acquireBrowser / ensureBrowserSession）。",
            },
          ],
          details: { switched: false, reason: "no_browser" } satisfies OpenChatListDetails,
        };
      }

      let page: Page | null = deps.getPage?.() ?? null;
      if (!page || page.isClosed()) {
        try {
          page = (await pickExistingPage(browser)) ?? (await browser.newPage());
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          return {
            content: [{ type: "text", text: `无法获取或新建标签页：${msg}` }],
            details: { switched: false, reason: "navigation_error" } satisfies OpenChatListDetails,
          };
        }
      }

      try {
        deps.setSessionPage?.(page);
        await page.bringToFront();
        if (SHOULD_DISABLE_JS) {
          await page.setJavaScriptEnabled(false);
          console.error("[open_chat_list] javascript_disabled=true");
        }

        await page.goto(DEFAULT_CHAT_LIST_URL, {
          waitUntil: "load",
          timeout: 60_000,
        });
        const url = page.url();
        const { loggedIn } = await probeLoggedInFromPage(page);
        console.error(`[boss-zhipin-agent] open_chat_list ok url=${url} loggedIn=${String(loggedIn)}`);
        return {
          content: [
            {
              type: "text",
              text: [
                `已打开沟通列表页：${url}`,
                loggedIn
                  ? "当前页已检测到登录状态。"
                  : "当前页未检测到登录状态，请在浏览器中登录 Boss 直聘后再操作。",
              ].join("\n"),
            },
          ],
          details: { switched: true, url, loggedIn, reason: "ok" } satisfies OpenChatListDetails,
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(`[boss-zhipin-agent] open_chat_list error: ${msg}`);
        return {
          content: [{ type: "text", text: `打开沟通列表页失败：${msg}` }],
          details: { switched: false, reason: "navigation_error" } satisfies OpenChatListDetails,
        };
      }
    },
  };
}
