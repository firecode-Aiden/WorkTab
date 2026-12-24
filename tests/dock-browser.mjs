import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
await mkdir(path.join(root, "test-results"), { recursive: true });
const cache = path.join(process.env.LOCALAPPDATA, "ms-playwright");
const versions = (await readdir(cache))
  .filter((name) => /^chromium-\d+$/.test(name))
  .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
const executablePath =
  process.env.CHROMIUM_PATH ||
  path.join(cache, versions[0], "chrome-win64", "chrome.exe");
const extension = path.join(root, "extension");
const profile = await mkdtemp(path.join(root, "test-results", "dock-profile-"));
const context = await chromium.launchPersistentContext(profile, {
  executablePath,
  headless: true,
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
  ],
  viewport: { width: 1920, height: 1080 },
});
const errors = [];
try {
  const worker =
    context.serviceWorkers()[0] ||
    (await context.waitForEvent("serviceworker"));
  const url = `chrome-extension://${new URL(worker.url()).hostname}/newtab.html`;
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await page.waitForSelector("#shortcuts .shortcut");
  const other = await context.newPage();
  await other.goto(url);
  await other.waitForSelector("#shortcuts .shortcut");
  const source = page.locator("#shortcuts .shortcut > a").first();
  const name = await source.getAttribute("aria-label");
  const dock = page.locator("#dock");
  const pinned = () => dock.getByLabel(name, { exact: true });
  const outside = page.locator("#section-title");
  const initialPages = context.pages().length;
  await source.dragTo(dock);
  await pinned().waitFor({ timeout: 5000 });
  await other.locator("#dock").getByLabel(name, { exact: true }).waitFor();
  await source.dragTo(dock);
  assert.equal(await pinned().count(), 1);
  await pinned().dragTo(dock);
  assert.equal(await pinned().count(), 1);
  await pinned().dragTo(outside);
  await pinned().waitFor({ state: "hidden" });
  assert.equal(await source.count(), 1);
  await other
    .locator("#dock")
    .getByLabel(name, { exact: true })
    .waitFor({ state: "hidden" });
  await page.reload();
  assert.equal(await pinned().count(), 0);
  console.log(
    "通过：拖入固定、重复添加无重复、Dock 内放回、拖出保留网站、刷新与跨标签页",
  );
  await source.dragTo(outside);
  assert.equal(await pinned().count(), 0);
  await source.dragTo(dock);
  await pinned().waitFor();
  const box = await pinned().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 120, { steps: 12 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await pinned().count(), 1);
  assert.equal(
    await dock.evaluate((node) => node.classList.contains("drag-active")),
    false,
  );
  assert.equal(context.pages().length, initialPages);
  // 拖动期间跨标签页更新会替换链接节点，取消仍必须清理会话。
  const changing = await pinned().boundingBox();
  await page.mouse.move(
    changing.x + changing.width / 2,
    changing.y + changing.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(changing.x + changing.width / 2, changing.y - 100, {
    steps: 12,
  });
  await other.evaluate(() =>
    chrome.runtime.sendMessage({
      type: "mutate",
      operation: { type: "settings", value: { overlay: 40 } },
    }),
  );
  await page.waitForFunction(
    () => !document.querySelector(".shortcut-dragging"),
  );
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(
    await dock.evaluate((node) => node.classList.contains("drag-active")),
    false,
  );
  assert.equal(await pinned().count(), 1);
  console.log("通过：拖动期间跨标签页重绘后取消，原固定状态保留");
  // 页面外来的链接和文件不得改变 Dock。
  const count = await dock.locator("a").count();
  await dock.evaluate((node) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/uri-list", "https://example.com/");
    node.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }),
    );
  });
  assert.equal(await dock.locator("a").count(), count);
  console.log(
    "通过：普通快捷方式拖到其他区域、Esc 取消、外来链接忽略，拖放不会打开网站",
  );
  while (await dock.locator("a").count()) {
    const remaining = await dock.locator("a").count();
    await dock.locator("a").first().dragTo(outside);
    await page.waitForFunction(
      (n) => document.querySelectorAll("#dock a").length === n,
      remaining - 1,
    );
  }
  await dock.waitFor({ state: "visible" });
  await page.screenshot({
    path: path.join(root, "test-results", "dock-empty.png"),
  });
  await source.dragTo(dock);
  await pinned().waitFor();
  await page.screenshot({
    path: path.join(root, "test-results", "dock-drag.png"),
  });
  // 工具区及 AI 区同样可拖入。
  for (const selector of [
    '#shortcuts a[aria-label="Gmail"]',
    '#shortcuts a[aria-label="豆包"]',
  ]) {
    const link = page.locator(selector).first();
    const label = await link.getAttribute("aria-label");
    await link.dragTo(dock);
    await dock.getByLabel(label, { exact: true }).waitFor();
  }
  await page.reload();
  await pinned().waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "通过：全部移除后的空 Dock 可重新加入，统一网格网站加入、持久化及无脚本错误",
  );
} finally {
  await context.close();
}
