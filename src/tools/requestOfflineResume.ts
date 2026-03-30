import { Type } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import type { Page } from "puppeteer-core";
import { createWaitManualLoginRequiredText, isBossChatIndexUrl } from "./loginShared.js";

export type RequestOfflineResumeDetails = {
  ok: boolean;
  reason:
    | "ok"
    | "skipped_already_have_resume"
    | "no_page"
    | "not_chat_list"
    | "not_in_candidate_chat"
    | "not_available"
    | "confirm_not_found"
    | "error";
  currentUrl?: string;
  error?: string;
};

export type RequestOfflineResumeToolDeps = {
  getPage?: () => Page | null | undefined;
};

type TextBlock = { type: "text"; text: string };

/**
 * 与「索取离线简历」工具相同逻辑，供 `send_chat_message` 附带索简历等场景复用。
 * 调用方需已保证 `page` 存在。
 */
export async function runRequestOfflineResume(page: Page): Promise<{
  content: TextBlock[];
  details: RequestOfflineResumeDetails;
}> {
  try {
    const currentUrl = page.url();
    if (!isBossChatIndexUrl(currentUrl)) {
      return {
        content: [{ type: "text", text: "请先进入聊天列表页（/web/chat/index）并打开候选人聊天。" }],
        details: { ok: false, reason: "not_chat_list", currentUrl } satisfies RequestOfflineResumeDetails,
      };
    }

    const inCandidateChat = await page.$(".base-info-single-container");
    if (!inCandidateChat) {
      return {
        content: [{ type: "text", text: "请先打开候选人聊天详情页，再执行索取离线简历。" }],
        details: {
          ok: false,
          reason: "not_in_candidate_chat",
          currentUrl,
        } satisfies RequestOfflineResumeDetails,
      };
    }

    const hasFriendResumeAttachment = (await page.evaluate(`(() => {
      const items = Array.from(document.querySelectorAll(".chat-message-list .message-item"));
      return items.some((item) => !!item.querySelector(".item-friend .resume-icon"));
    })()`)) as boolean;

    if (hasFriendResumeAttachment) {
      console.error("[boss-zhipin-agent] request_offline_resume skipped: friend resume already in chat");
      return {
        content: [
          {
            type: "text",
            text: "历史消息中已有候选人发来的附件简历，已跳过索取离线简历。",
          },
        ],
        details: {
          ok: true,
          reason: "skipped_already_have_resume",
          currentUrl: page.url(),
        } satisfies RequestOfflineResumeDetails,
      };
    }

    const availability = (await page.evaluate(`(() => {
      const items = Array.from(document.querySelectorAll(".operate-icon-item"));
      const target = items.find((el) => {
        const text = (el.querySelector(".operate-btn")?.textContent ?? "").replace(/\\s+/g, "");
        return text.includes("求简历");
      });
      if (!target) return { found: false, available: false };
      const btn = target.querySelector(".operate-btn");
      const className = [target.className ?? "", btn?.className ?? ""].join(" ");
      const disabled = /disabled|forbid|ban/.test(className);
      return { found: true, available: !disabled };
    })()`)) as { found: boolean; available: boolean };

    if (!availability.found || !availability.available) {
      return {
        content: [
          {
            type: "text",
            text: "当前不可索取离线简历。通常需要双方至少各发送过一条消息后，才会变为可索取状态。",
          },
        ],
        details: {
          ok: false,
          reason: "not_available",
          currentUrl,
        } satisfies RequestOfflineResumeDetails,
      };
    }

    const clicked = (await page.evaluate(`(() => {
      const items = Array.from(document.querySelectorAll(".operate-icon-item"));
      const target = items.find((el) => {
        const text = (el.querySelector(".operate-btn")?.textContent ?? "").replace(/\\s+/g, "");
        return text.includes("求简历");
      });
      if (!target) return false;
      const host = target;
      host.scrollIntoView({ block: "center", inline: "nearest" });
      const btn = target.querySelector(".operate-btn");
      (btn || host).click();
      return true;
    })()`)) as boolean;

    if (!clicked) {
      return {
        content: [{ type: "text", text: "未找到“求简历”按钮，无法执行索取。" }],
        details: { ok: false, reason: "not_available", currentUrl } satisfies RequestOfflineResumeDetails,
      };
    }

    const confirmed = (await page.evaluate(`(() => {
      const confirms = Array.from(document.querySelectorAll(".exchange-tooltip .boss-btn-primary.boss-btn"));
      const visible = confirms.find((el) => {
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
      });
      if (!visible) return false;
      visible.click();
      return true;
    })()`)) as boolean;

    if (!confirmed) {
      return {
        content: [{ type: "text", text: "已点击“求简历”，但未找到确认按钮（确定）。" }],
        details: {
          ok: false,
          reason: "confirm_not_found",
          currentUrl: page.url(),
        } satisfies RequestOfflineResumeDetails,
      };
    }

    console.error("[boss-zhipin-agent] request_offline_resume ok");
    return {
      content: [{ type: "text", text: "已发起索取离线简历请求。" }],
      details: {
        ok: true,
        reason: "ok",
        currentUrl: page.url(),
      } satisfies RequestOfflineResumeDetails,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[boss-zhipin-agent] request_offline_resume error: ${message}`);
    return {
      content: [{ type: "text", text: `索取离线简历失败：${message}` }],
      details: {
        ok: false,
        reason: "error",
        error: message,
      } satisfies RequestOfflineResumeDetails,
    };
  }
}

export function createRequestOfflineResumeTool(
  deps: RequestOfflineResumeToolDeps = {}
): AgentTool {
  return {
    name: "request_offline_resume",
    label: "索取离线简历",
    description:
      "在候选人聊天详情页点击「求简历」并确认；若历史消息里已有对方发来的附件简历卡片则跳过，不发起索取。需先执行 open_chat_list。",
    parameters: Type.Object({}),
    execute: async (_toolCallId, _params, _signal) => {
      console.error("[boss-zhipin-agent] request_offline_resume called");
      const page = deps.getPage?.() ?? null;
      if (!page) {
        return {
          content: [{ type: "text", text: createWaitManualLoginRequiredText("索取离线简历") }],
          details: { ok: false, reason: "no_page" } satisfies RequestOfflineResumeDetails,
        };
      }
      return runRequestOfflineResume(page);
    },
  };
}
