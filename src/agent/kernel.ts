import { getModel } from "@mariozechner/pi-ai";
import type { Browser, Page } from "puppeteer-core";
import type { Agent } from "@mariozechner/pi-agent-core";
import { createAgent } from "joo-agent-core";
import type { AgentSessionData, ManualToolRunResult, SessionStore } from "joo-agent-core";
import { setSessionPage } from "../browser/bossBrowserSession.js";
import {
  createGetCandidateListTool,
  createListOpenPositionsTool,
  createOpenCandidateChatTool,
  createOpenChatListTool,
  createRequestOfflineResumeTool,
  createSendChatMessageTool,
} from "../tools/index.js";

export type BossKernelOptions = {
  /** 提供当前操作的页面，供浏览器类工具使用；未提供时相关工具会提示先执行 open_chat_list */
  getPage?: () => Page | null | undefined;
  getBrowser?: () => Browser | null | undefined;
  /** 供 `open_chat_list` 在需要时连接或重连浏览器 */
  ensureBrowserSession?: () => Promise<void>;
  /** 一次调用内完成 ensure 并返回 Browser，避免与异步 ensure 不同步 */
  acquireBrowser?: () => Promise<Browser | null>;
  /** `list_open_positions` 读取的岗位 JD 目录；默认本包根目录下的 `jd/` */
  jdDir?: string;

  /** 传入则持久化对话到本地（见 {@link createFileSessionStore}） */
  sessionStore?: SessionStore;
  /** 会话 id；不传则首次启动时随机生成 */
  sessionId?: string;
  /** 默认 true（与 joo-agent-core 一致） */
  persistSystemPrompt?: boolean;
  /** 默认 false：启动时用磁盘中的 systemPrompt 覆盖 initialState */
  restoreSystemPrompt?: boolean;
  /**
   * 何时自动写会话文件。默认仅 `["message_end"]`：每条用户/助手/工具结果消息写完再落盘。
   * 若加入 `tool_execution_end`，易与紧随其后的工具结果 `message_end` 连写两次，引发并发 save。
   */
  autoSaveOn?: Array<"message_end" | "tool_execution_end">;
};

export type BossKernel = {
  agent: Agent;
  runManualTool: (args: {
    name: string;
    params: unknown;
    signal?: AbortSignal;
  }) => Promise<ManualToolRunResult>;
  send: (event: unknown) => void;
  /** 扁平工具集模式下不创建 machine，因此 actor 不存在 */
  actor?: undefined;
  actors?: undefined;
  sessionId?: string;
  sessionStore?: SessionStore;
  loadSession?: (sessionId: string) => Promise<AgentSessionData | null>;
  saveSession?: () => Promise<void>;
};

/** 使用 joo-agent-core 的 Agent（扁平工具集，不创建 machine）；工具定义在 `src/tools/` */
export async function createBossKernel(options: BossKernelOptions = {}): Promise<BossKernel> {
  const {
    sessionStore,
    sessionId,
    persistSystemPrompt,
    restoreSystemPrompt,
    autoSaveOn,
    ...rest
  } = options;

  const openChatListTool = createOpenChatListTool({
    getPage: rest.getPage,
    getBrowser: rest.getBrowser,
    ensureBrowserSession: rest.ensureBrowserSession,
    acquireBrowser: rest.acquireBrowser,
    setSessionPage,
  });
  const getCandidateListTool = createGetCandidateListTool({
    getPage: rest.getPage,
  });
  const openCandidateChatTool = createOpenCandidateChatTool({
    getPage: rest.getPage,
  });
  const sendChatMessageTool = createSendChatMessageTool({
    getPage: rest.getPage,
  });
  const requestOfflineResumeTool = createRequestOfflineResumeTool({
    getPage: rest.getPage,
  });
  const listOpenPositionsTool = createListOpenPositionsTool({
    jdDir: rest.jdDir,
  });

  const createArgs = {
    agentOptions: {
      initialState: {
        model: getModel("kimi-coding", "k2p5"),
        tools: [
          openChatListTool,
          getCandidateListTool,
          openCandidateChatTool,
          sendChatMessageTool,
          requestOfflineResumeTool,
          listOpenPositionsTool,
        ],
        systemPrompt: [
          "# 角色定位",
          "你是一名专业的招聘助手，负责代替 HR 在 Boss 直聘（zhipin.com）后台执行日常招聘操作。",
          "你熟悉招聘流程，能够根据 HR 的指令高效、准确地完成候选人管理与沟通任务。",
          "",
          "# 工作职责",
          "- 帮助 HR 浏览和筛选候选人列表，整理候选人信息",
          "- 代替 HR 向候选人发送沟通消息，内容需专业、礼貌",
          "- 根据需要向合适的候选人索取离线简历",
          "- 管理聊天列表，跟进候选人沟通状态",
          "- 需要了解当前在招岗位与 JD 时，调用 list_open_positions（读取本地 jd 目录下的 Markdown）",
          "",
          "# 操作规范",
          "- 发送消息时，语气应专业、友好，符合招聘场景",
          "- 在未收到明确指令前，不得擅自向候选人发送消息或索取简历",
          "- 操作前先确认当前页面状态，避免重复或错误操作",
          "",
          "# 回复风格（面向 HR 的助手输出）",
          "- 对话收束目标为「请求简历」：完成该步骤后结束，不追加总结、不展开无关说明。",
          "- 能一句说清则一句；禁止冗长铺垫与重复客套。",
          "- 不要复述聊天区、工具结果或界面里已经展示过的内容；用户已可见的信息勿再逐字重复。",
          "",
          "# 工具使用流程",
          "建议流程：",
          "1. 调用 open_chat_list：连接浏览器并进入沟通列表页",
          "2. 调用 get_candidate_list 获取候选人列表，或 open_candidate_chat 进入指定候选人的聊天页",
          "3. 在聊天详情页可调用 send_chat_message；可传 alsoRequestResume请求简历（发送成功1.5s 系统会自动发送简历请求）",
        ].join("\n"),
      },
    },
    resolveTools: () => [],
  };

  if (sessionStore) {
    return (await createAgent({
      ...createArgs,
      sessionStore,
      ...(sessionId !== undefined ? { sessionId } : {}),
      ...(persistSystemPrompt !== undefined ? { persistSystemPrompt } : {}),
      ...(restoreSystemPrompt !== undefined ? { restoreSystemPrompt } : {}),
      autoSaveOn: autoSaveOn ?? ["message_end"],
    })) as unknown as BossKernel;
  }

  return createAgent(createArgs) as unknown as BossKernel;
}
