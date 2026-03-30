import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentSessionData, SessionStore } from "joo-agent-core";

/** 仅允许安全字符，避免路径穿越（文件名 = `${id}.json`） */
export function assertSafeSessionId(sessionId: string): void {
  if (!sessionId || sessionId.length > 200) {
    throw new Error("sessionId invalid: empty or too long");
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(sessionId)) {
    throw new Error(`sessionId contains unsafe characters: ${sessionId}`);
  }
}

function sessionFilePath(dir: string, sessionId: string): string {
  assertSafeSessionId(sessionId);
  return join(dir, `${sessionId}.json`);
}

/**
 * 将会话（systemPrompt + messages）以 JSON 写入目录，每会话一个文件。
 * 写入采用临时文件 + rename，降低断电损坏概率。
 */
export function createFileSessionStore(dir: string): SessionStore {
  async function ensureDir(): Promise<void> {
    await mkdir(dir, { recursive: true });
  }

  return {
    async load(sessionId) {
      await ensureDir();
      const path = sessionFilePath(dir, sessionId);
      try {
        const raw = await readFile(path, "utf8");
        const parsed = JSON.parse(raw) as AgentSessionData;
        if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.messages)) {
          return null;
        }
        return parsed;
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "ENOENT") return null;
        throw e;
      }
    },

    async save(sessionId, data) {
      await ensureDir();
      const path = sessionFilePath(dir, sessionId);
      const body = JSON.stringify(data, null, 0);
      // 必须唯一：同一毫秒内并发 save 若共用 tmp 名，先 rename 会移走文件，后一次 rename 报 ENOENT
      const tmp = `${path}.${process.pid}.${Date.now()}.${randomBytes(8).toString("hex")}.tmp`;
      await writeFile(tmp, body, "utf8");
      await rename(tmp, path);
    },

    async list() {
      await ensureDir();
      const names = await readdir(dir);
      return names.filter((n) => n.endsWith(".json")).map((n) => n.replace(/\.json$/u, ""));
    },
  };
}
