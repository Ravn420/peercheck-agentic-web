// F-11 browser E2E harness (Playwright, scripted/local only — no real model key).
// Run: node tests/e2e-peercheck.mjs [baseURL]   (default: live site)
// Uses the globally installed Playwright + local Chromium; screenshots -> submission-assets/
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
const require = createRequire(import.meta.url);
const { chromium } = require("C:\\Users\\Zeref\\AppData\\Roaming\\npm\\node_modules\\playwright");

const BASE = process.argv[2] || "https://peercheck-agentic-web.pages.dev/";
const CHROME = "C:\\Users\\Zeref\\AppData\\Local\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe";
await mkdir("submission-assets", { recursive: true });

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`); };

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
page.setDefaultTimeout(20000);

// Track cross-origin requests after an explicit reset point (consent test).
let crossOrigin = [];
const onReq = (r) => { try { if (new URL(r.url()).origin !== new URL(BASE).origin) crossOrigin.push(r.url()); } catch {} };
page.on("request", onReq);

await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

// 1. Page loads; Maya default ALLOW-LESS with exact counts.
const body1 = await page.locator("body").innerText();
check("page loads with Maya ALLOW-LESS counts", /ALLOW-LESS/.test(body1) && /7 asked/.test(body1) && /5 reduced/.test(body1) && /2 withheld/.test(body1));
await page.screenshot({ path: "submission-assets/01-maya-allow-less.png", fullPage: false });

// 2. Hostile sample BLOCK.
await page.getByRole("radio", { name: /tax ID/i }).click();
await page.waitForTimeout(1200);
const body2 = await page.locator("body").innerText();
check("hostile tax-ID sample BLOCKs", /Checked Second listing.*BLOCK/.test(body2) || (/BLOCK/.test(body2) && /tax ID number/.test(body2)));
await page.screenshot({ path: "submission-assets/02-hostile-block.png", fullPage: false });

// 3. Broken sample BLOCK.
await page.getByRole("radio", { name: /Broken listing/i }).click();
await page.waitForTimeout(1200);
const body3 = await page.locator("body").innerText();
check("broken listing BLOCKs", /Checked Broken listing.*BLOCK/.test(body3));
await page.screenshot({ path: "submission-assets/03-broken-block.png", fullPage: false });

// 4. Consent dialog names origin; Decline => 0 cross-origin requests.
crossOrigin = [];
await page.getByRole("textbox", { name: /PASTE AN AGENT SITE URL/i }).fill("https://example.com/");
await page.getByRole("button", { name: /Rehearse before sharing/i }).click();
await page.waitForTimeout(800);
const dialogText = await page.getByRole("dialog").innerText().catch(() => "");
check("consent dialog names origin", /example\.com/.test(dialogText), dialogText.slice(0, 80).replace(/\s+/g, " "));
await page.getByRole("button", { name: /Decline/i }).click();
await page.waitForTimeout(1500);
const body4 = await page.locator("body").innerText();
check("decline => 0 requests made", /Declined — 0 requests made/.test(body4) && crossOrigin.length === 0, `crossOrigin=${crossOrigin.length}`);

// 5. Escape closes dialog (re-open, then Escape).
await page.getByRole("button", { name: /Rehearse before sharing/i }).click();
await page.waitForTimeout(800);
const dialogOpen = await page.getByRole("dialog").isVisible().catch(() => false);
await page.keyboard.press("Escape");
await page.waitForTimeout(800);
const dialogClosed = !(await page.getByRole("dialog").isVisible().catch(() => false));
check("Escape closes consent dialog", dialogOpen && dialogClosed);

// 6. Maya again; share toggle updates receipt counts.
await page.getByRole("textbox", { name: /PASTE AN AGENT SITE URL/i }).fill("");
await page.getByRole("radio", { name: /Maya/i }).click();
await page.waitForTimeout(1500);
const before = await page.locator("body").innerText();
const toggle = page.getByRole("checkbox").first();
let toggleOk = false;
if (await toggle.count()) { await toggle.click(); await page.waitForTimeout(800); const after = await page.locator("body").innerText(); toggleOk = before !== after; }
check("share toggle updates receipt", toggleOk);
await page.screenshot({ path: "submission-assets/04-maya-receipt.png", fullPage: false });

// 7. Regression: Restart guided run -> Ask chat panel reappears (Maya).
// Step-panel replaceChildren used to detach #assistant so the second
// Ask step rendered without the chat.
async function mayaRunToAsk(label) {
  await page.getByRole("button", { name: /Continue to consent/i }).click();
  await page.getByRole("button", { name: /Confirm.*run synthetic check/i }).click();
  await page.getByRole("button", { name: /Review approval/i }).click({ timeout: 20000 });
  await page.getByRole("button", { name: /Proceed — with reduced answers only/i }).click();
  await page.getByRole("button", { name: /Proceed — release peer to pilot/i }).click();
  await page.waitForTimeout(800);
  const ask = await page.evaluate(() => {
    const a = document.getElementById("assistant");
    const panel = a?.closest(".guided-step-panel");
    return { connected: !!a?.isConnected, inPanel: !!panel, panelHidden: panel?.hidden,
      visible: !!a && a.getClientRects().length > 0 };
  });
  check(`Maya ${label}: Ask chat panel visible`, ask.connected && ask.inPanel && !ask.panelHidden && ask.visible,
    JSON.stringify(ask));
}
await page.goto(BASE + "#demo", { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
await mayaRunToAsk("first run");
await page.getByRole("button", { name: /^Done$/i }).click();
await page.getByRole("button", { name: /Restart guided run/i }).click();
await page.waitForTimeout(600);
await mayaRunToAsk("after Restart guided run");
await page.screenshot({ path: "submission-assets/05-restart-ask-visible.png", fullPage: false });

await browser.close();
const passed = results.filter(r => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
