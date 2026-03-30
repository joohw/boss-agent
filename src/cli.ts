import "dotenv/config";
import { connectBrowser } from "./browser/cdpBrowser.js";
import { createBossKernel } from "./agent/kernel.js";
import { BOSS_DEFAULT_LANDING_URL } from "./tools/loginShared.js";

const BOSS_HOME = process.env.BOSS_START_URL?.trim() || BOSS_DEFAULT_LANDING_URL;

async function main(): Promise<void> {
  const browser = await connectBrowser();
  const pages = await browser.pages();
  const page = pages[0] ?? (await browser.newPage());

  await page.goto(BOSS_HOME, { waitUntil: "domcontentloaded" });
  console.error("[cdp] opened:", page.url());

  const kernel = await createBossKernel();
  console.error("[kernel] tools:", (kernel.agent.state.tools ?? []).map((t) => t.name).join(", "));

  await browser.disconnect();
  console.error("[cdp] disconnected (demo exit).");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
