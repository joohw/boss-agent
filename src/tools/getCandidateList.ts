import { Type } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import type { Page } from "puppeteer-core";
import { createWaitManualLoginRequiredText, isBossChatIndexUrl } from "./loginShared.js";

export type GetCandidateListDetails = {
  ok: boolean;
  count: number;
  reason: "ok" | "no_page" | "not_chat_list" | "error";
  /** 列表中带未读角标（.badge-count）的候选人数 */
  candidatesWithUnreadBadge?: number;
  candidates?: CandidateItem[];
  error?: string;
};

export type GetCandidateListToolDeps = {
  getPage?: () => Page | null | undefined;
};

type CandidateItem = {
  name: string;
  job: string;
  time: string;
  message: string;
  /** 未读消息数，来自列表项 .badge-count；无角标为 0 */
  unreadCount: number;
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 切换「全部 / 未读」后列表可能先清空再异步拉取；不能在「连续两次为 0」时立刻结束，否则容易读到加载中的空列表。 */
async function waitForCandidateListSettled(
  page: Page,
  opts: { timeoutMs: number; pollMs: number; minMsBeforeEmptyOk: number }
): Promise<void> {
  const start = Date.now();
  let prev = -1;
  let stable = 0;
  while (Date.now() - start < opts.timeoutMs) {
    const n = (await page.evaluate(
      `(() => document.querySelectorAll(".geek-item").length)()`
    )) as number;
    const elapsed = Date.now() - start;
    if (n === prev) {
      stable++;
    } else {
      prev = n;
      stable = 1;
    }
    if (stable >= 2) {
      if (n > 0) {
        return;
      }
      if (n === 0 && elapsed >= opts.minMsBeforeEmptyOk) {
        return;
      }
    }
    await new Promise((r) => setTimeout(r, opts.pollMs));
  }
}

async function clickChatFilterTabAll(page: Page): Promise<void> {
  await page.evaluate(`(() => {
    const targetText = "全部";
    const container = document.querySelector(".chat-message-filter-left");
    if (!container) return;
    const spans = Array.from(container.querySelectorAll("span"));
    const norm = (v) => (v ?? "").replace(/\\s+/g, "");
    const target = spans.find((el) => norm(el.textContent).includes(targetText));
    if (!target) return;
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    target.click();
  })()`);
}

export function createGetCandidateListTool(deps: GetCandidateListToolDeps = {}): AgentTool {
  return {
    name: "get_candidate_list",
    label: "获取候选人列表",
    description:
      "读取当前「全部」聊天列表中的候选人信息并返回明细；每人若有未读，从头像旁角标（.badge-count）解析条数并写在文本中。需先执行 open_chat_list。",
    parameters: Type.Object({
      note: Type.Optional(Type.String({ description: "可选备注" })),
    }),
    execute: async (_toolCallId, params, _signal) => {
      const { note } = params as { note?: string };
      const trimmedNote = note?.trim();
      console.error(`[boss-zhipin-agent] get_candidate_list called${trimmedNote ? ` note=${trimmedNote}` : ""}`);
      try {
        const page = deps.getPage?.() ?? null;
        if (!page) {
          console.error("[boss-zhipin-agent] candidate_list no_page");
          return {
            content: [{ type: "text", text: createWaitManualLoginRequiredText("获取候选人列表") }],
            details: {
              ok: false,
              count: 0,
              reason: "no_page",
            } satisfies GetCandidateListDetails,
          };
        }
        const currentUrl = page.url();
        if (!isBossChatIndexUrl(currentUrl)) {
          console.error(`[boss-zhipin-agent] candidate_list not_chat_list url=${currentUrl}`);
          return {
            content: [{ type: "text", text: "请先进入聊天列表页（/web/chat/index）再获取候选人列表。" }],
            details: {
              ok: false,
              count: 0,
              reason: "not_chat_list",
            } satisfies GetCandidateListDetails,
          };
        }

        await page.waitForFunction(
          `(() => {
            const filter = document.querySelector(".chat-message-filter-left");
            if (!filter) return false;
            const tabs = Array.from(filter.querySelectorAll("span"));
            if (tabs.length < 2) return false;
            const list = document.querySelector(".chat-list, .chat-item-list, .geek-list");
            const hasItems = document.querySelectorAll(".geek-item").length > 0;
            return !!list || hasItems;
          })()`,
          { timeout: 8_000 }
        );

        await clickChatFilterTabAll(page);
        await delay(520);
        await delay(450);
        await clickChatFilterTabAll(page);
        await delay(520);
        await waitForCandidateListSettled(page, {
          timeoutMs: 10_000,
          pollMs: 220,
          minMsBeforeEmptyOk: 2_800,
        });

        const items = (await page.evaluate(
          `(() => {
            const norm = (v) => (v ?? "").replace(/\\s+/g, " ").trim();
            return Array.from(document.querySelectorAll(".geek-item")).map((el) => {
              const name = norm(el.querySelector(".geek-name")?.textContent);
              const job = norm(el.querySelector(".source-job")?.textContent);
              const time = norm(el.querySelector(".time")?.textContent);
              const message = norm(el.querySelector(".push-text")?.textContent);
              const badge = el.querySelector(".badge-count");
              let unreadCount = 0;
              if (badge) {
                const digits = norm(badge.textContent).replace(/\\D/g, "");
                if (digits) unreadCount = parseInt(digits, 10) || 0;
              }
              return { name, job, time, message, unreadCount };
            });
          })()`
        )) as CandidateItem[];

        const candidates = items.filter((it) => it.name) as CandidateItem[];
        const withUnread = candidates.filter((it) => it.unreadCount > 0).length;
        console.error(`[boss-zhipin-agent] candidate_list extracted=${candidates.length} withUnreadBadge=${withUnread}`);
        const lines = candidates.map((it, idx) => {
          const base = `${idx + 1}. ${it.name}${it.job ? `｜${it.job}` : ""}`;
          const meta = [
            it.unreadCount > 0 ? `未读:${it.unreadCount}` : "",
            it.time ? `时间:${it.time}` : "",
            it.message ? `消息:${it.message}` : "",
          ]
            .filter(Boolean)
            .join("｜");
          return meta ? `${base}｜${meta}` : base;
        });
        const logText = lines.length > 0 ? lines.join("\n") : "(empty)";
        console.error(`[boss-zhipin-agent] candidate_list count=${candidates.length}\n${logText}`);
        const previewText =
          lines.length > 0 ? `候选人明细：\n${lines.join("\n")}` : "候选人明细：暂无。";

        return {
          content: [
            {
              type: "text",
              text: [
                `已获取候选人列表（全部），共 ${candidates.length} 条；其中 ${withUnread} 人有未读角标。`,
                trimmedNote ? `备注：${trimmedNote}` : "",
                previewText,
              ]
                .filter(Boolean)
                .join("\n"),
            },
          ],
          details: {
            ok: true,
            count: candidates.length,
            reason: "ok",
            candidatesWithUnreadBadge: withUnread,
            candidates,
          } satisfies GetCandidateListDetails,
        };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        console.error(`[boss-zhipin-agent] candidate_list error: ${message}`);
        return {
          content: [{ type: "text", text: `获取候选人列表失败：${message}` }],
          details: {
            ok: false,
            count: 0,
            reason: "error",
            error: message,
          } satisfies GetCandidateListDetails,
        };
      }
    },
  };
}
