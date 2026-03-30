import { Type } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import type { Page } from "puppeteer-core";
import {
  createWaitManualLoginRequiredText,
  isBossChatIndexUrl,
  sleep,
} from "./loginShared.js";
import {
  runRequestOfflineResume,
  type RequestOfflineResumeDetails,
} from "./requestOfflineResume.js";

export type SendChatMessageDetails = {
  ok: boolean;
  reason: "ok" | "no_page" | "not_chat_list" | "no_input" | "send_failed" | "error";
  text?: string;
  currentUrl?: string;
  error?: string;
  /** 当 `alsoRequestResume` 为 true 时，附带「求简历」流程的结果 */
  resumeRequest?: RequestOfflineResumeDetails;
};

export type SendChatMessageToolDeps = {
  getPage?: () => Page | null | undefined;
};

export function createSendChatMessageTool(deps: SendChatMessageToolDeps = {}): AgentTool {
  return {
    name: "send_chat_message",
    label: "发送聊天消息",
    description:
      "在当前候选人聊天窗口输入并发送消息。可选 alsoRequestResume：消息发送成功并等待 1.5s 后再执行「求简历」并确认（与 request_offline_resume 相同）；已有对方附件简历时会跳过。需先执行 open_chat_list。",
    parameters: Type.Object({
      text: Type.String({ description: "要发送的消息内容" }),
      alsoRequestResume: Type.Optional(
        Type.Boolean({
          description:
            "若为 true：先等消息发送成功，再固定等待 1.5 秒，然后点击「求简历」并确认；已有对方附件简历时会跳过",
        })
      ),
    }),
    execute: async (_toolCallId, params, _signal) => {
      const { text, alsoRequestResume = false } = params as { text: string; alsoRequestResume?: boolean };
      const messageText = text.trim();
      console.error(
        `[boss-zhipin-agent] send_chat_message called len=${messageText.length} alsoRequestResume=${String(alsoRequestResume)}`
      );
      if (!messageText) {
        return {
          content: [{ type: "text", text: "消息内容为空，未发送。" }],
          details: { ok: false, reason: "send_failed" } satisfies SendChatMessageDetails,
        };
      }

      try {
        const page = deps.getPage?.() ?? null;
        if (!page) {
          return {
            content: [{ type: "text", text: createWaitManualLoginRequiredText("发送消息") }],
            details: { ok: false, reason: "no_page" } satisfies SendChatMessageDetails,
          };
        }
        const currentUrl = page.url();
        if (!isBossChatIndexUrl(currentUrl)) {
          return {
            content: [{ type: "text", text: "请先进入聊天列表页（/web/chat/index）并打开候选人聊天。" }],
            details: { ok: false, reason: "not_chat_list", currentUrl } satisfies SendChatMessageDetails,
          };
        }

        const input = await page.$("#boss-chat-editor-input");
        if (!input) {
          return {
            content: [{ type: "text", text: "未找到聊天输入框（#boss-chat-editor-input）。" }],
            details: { ok: false, reason: "no_input", currentUrl } satisfies SendChatMessageDetails,
          };
        }

        await input.click({ delay: 20 });
        await page.keyboard.down("Control");
        await page.keyboard.press("KeyA");
        await page.keyboard.up("Control");
        await page.keyboard.press("Backspace");
        await page.keyboard.type(messageText, { delay: 15 });
        await page.keyboard.press("Enter");

        console.error(`[boss-zhipin-agent] send_chat_message ok text=${messageText}`);
        if (alsoRequestResume) {
          await sleep(1_500, _signal);
        }
        if (!alsoRequestResume) {
          return {
            content: [{ type: "text", text: `已发送消息：${messageText}` }],
            details: {
              ok: true,
              reason: "ok",
              text: messageText,
              currentUrl: page.url(),
            } satisfies SendChatMessageDetails,
          };
        }

        const resume = await runRequestOfflineResume(page);
        const resumeText = resume.content.map((c) => c.text).join("\n");
        return {
          content: [
            {
              type: "text",
              text: [`已发送消息：${messageText}`, resumeText].filter(Boolean).join("\n\n"),
            },
          ],
          details: {
            ok: true,
            reason: "ok",
            text: messageText,
            currentUrl: page.url(),
            resumeRequest: resume.details,
          } satisfies SendChatMessageDetails,
        };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        console.error(`[boss-zhipin-agent] send_chat_message error: ${message}`);
        return {
          content: [{ type: "text", text: `发送消息失败：${message}` }],
          details: {
            ok: false,
            reason: "error",
            error: message,
          } satisfies SendChatMessageDetails,
        };
      }
    },
  };
}
