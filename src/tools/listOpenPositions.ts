import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Type } from "@sinclair/typebox";
import type { AgentTool } from "@mariozechner/pi-agent-core";

export type OpenPositionItem = {
  /** 文件名不含扩展名，一般即岗位名 */
  title: string;
  filename: string;
  content: string;
};

export type ListOpenPositionsDetails = {
  ok: boolean;
  count: number;
  jdDir: string;
  positions?: OpenPositionItem[];
  error?: string;
};

export type ListOpenPositionsToolDeps = {
  /**
   * 存放岗位 JD 的目录（每个岗位一个 .md/.MD 文件）。
   * 默认：本包根目录下的 `jd/`（相对 `src/tools` 或 `dist/tools` 解析）。
   */
  jdDir?: string;
};

function defaultJdDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.join(here, "..", "..", "jd");
}

function isMdFile(name: string): boolean {
  return name.toLowerCase().endsWith(".md");
}

export function createListOpenPositionsTool(deps: ListOpenPositionsToolDeps = {}): AgentTool {
  const jdDir = deps.jdDir ?? defaultJdDir();

  return {
    name: "list_open_positions",
    label: "列出在招岗位与JD",
    description:
      "读取 jd 目录下所有 Markdown 岗位说明文件（如 产品经理.MD），返回当前在招岗位名称及完整 JD 正文。不依赖浏览器。",
    parameters: Type.Object({
      note: Type.Optional(Type.String({ description: "可选备注" })),
    }),
    execute: async (_toolCallId, params, _signal) => {
      const { note } = params as { note?: string };
      const trimmedNote = note?.trim();
      console.error(
        `[boss-zhipin-agent] list_open_positions jdDir=${jdDir}${trimmedNote ? ` note=${trimmedNote}` : ""}`
      );

      try {
        const entries = await readdir(jdDir, { withFileTypes: true });
        const files = entries
          .filter((e) => e.isFile() && isMdFile(e.name))
          .map((e) => e.name)
          .sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));

        const positions: OpenPositionItem[] = [];
        for (const filename of files) {
          const full = path.join(jdDir, filename);
          const content = await readFile(full, "utf8");
          const base = path.basename(filename, path.extname(filename));
          positions.push({ title: base, filename, content });
        }

        const header = `已读取 ${positions.length} 个岗位 JD（目录：${jdDir}）`;
        const blocks = positions.map((p, i) => {
          const sep = "---";
          return [`## ${i + 1}. ${p.title}（${p.filename}）`, sep, p.content.trimEnd()].join("\n");
        });
        const textBody = blocks.length > 0 ? blocks.join("\n\n") : "（该目录下暂无 .md/.MD 岗位文件）";

        return {
          content: [
            {
              type: "text",
              text: [header, trimmedNote ? `备注：${trimmedNote}` : "", textBody].filter(Boolean).join("\n"),
            },
          ],
          details: {
            ok: true,
            count: positions.length,
            jdDir,
            positions,
          } satisfies ListOpenPositionsDetails,
        };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        console.error(`[boss-zhipin-agent] list_open_positions error: ${message}`);
        return {
          content: [{ type: "text", text: `读取岗位 JD 失败：${message}` }],
          details: {
            ok: false,
            count: 0,
            jdDir,
            error: message,
          } satisfies ListOpenPositionsDetails,
        };
      }
    },
  };
}
