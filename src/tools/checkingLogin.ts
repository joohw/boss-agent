import { Type } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import type { Page } from "puppeteer-core";
import {
  createWaitManualLoginRequiredText,
  probeLoggedInFromPage,
} from "./loginShared.js";

/** 工具返回里带给 `deriveEventFromTool` 的结构 */
export type CheckingLoginDetails = {
  loggedIn: boolean | null;
  url?: string;
  reason?: "no_page" | "ok" | "navigation_error";
};

export type CheckingLoginToolDeps = {
  getPage?: () => Page | null | undefined;
};

/**
 * `checkingLogin` 阶段：只检测当前页，不主动跳转，避免打断用户正在操作的页面。
 */
export function createCheckingLoginTool(deps: CheckingLoginToolDeps = {}): AgentTool {
  return {
    name: "checking_login",
    label: "检查登录状态",
    description: [
      "不主动跳转页面，直接在当前标签检测登录状态；",
      "若 URL 为 `/web/user/`、或顶栏区域出现「我要登录」、且未检测到昵称/退出登录等已登录信号，则判定未登录；",
      "若在 DOM 中看到顶栏昵称、或「退出登录」/logout 等信号则判定已登录（会短轮询以等待 SPA 渲染）。需先执行 open_chat_list。",
    ].join(""),
    parameters: Type.Object({
      note: Type.Optional(
        Type.String({ description: "可选备注，便于在日志中区分多次调用" })
      ),
    }),
    execute: async (_toolCallId, params, _signal) => {
      const note = (params as { note?: string }).note?.trim();
      const page = deps.getPage?.() ?? null;

      if (!page) {
        const text = [
          createWaitManualLoginRequiredText("检测登录状态"),
          note ? `（备注：${note}）` : "",
        ]
          .filter(Boolean)
          .join("");
        return {
          content: [{ type: "text", text }],
          details: { loggedIn: null, reason: "no_page" } satisfies CheckingLoginDetails,
        };
      }

      try {
        const { loggedIn, url } = await probeLoggedInFromPage(page);
        if (!loggedIn) {
          const summary = `未登录（当前页登录流 URL、或存在「我要登录」、或未检测到顶栏 user-name）：${url}`;
          return {
            content: [
              {
                type: "text",
                text: [summary, note ? `备注：${note}` : ""].filter(Boolean).join("\n"),
              },
            ],
            details: { loggedIn: false, url, reason: "ok" } satisfies CheckingLoginDetails,
          };
        }

        const summary = `已检测到顶栏登录用户昵称（user-name），判定已登录。URL：${url}`;
        return {
          content: [
            {
              type: "text",
              text: [summary, note ? `备注：${note}` : ""].filter(Boolean).join("\n"),
            },
          ],
          details: { loggedIn: true, url, reason: "ok" } satisfies CheckingLoginDetails,
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return {
          content: [
            {
              type: "text",
              text: `检查登录失败：${msg}${note ? `\n备注：${note}` : ""}`,
            },
          ],
          details: { loggedIn: null, reason: "navigation_error" } satisfies CheckingLoginDetails,
        };
      }
    },
  };
}
