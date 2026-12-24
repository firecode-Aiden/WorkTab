import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium, expect } from "playwright/test";

const root = path.resolve(import.meta.dirname, "..");
const results = path.join(root, "test-results");
await mkdir(results, { recursive: true });
const extension = await mkdtemp(path.join(results, "favorites-extension-"));
await cp(path.join(root, "extension"), extension, { recursive: true });
const manifestPath = path.join(extension, "manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
// openPopup() 不会授予 activeTab，测试副本只预授权本机夹具。
await writeFile(manifestPath, JSON.stringify({
  ...manifest, permissions: [...manifest.permissions, "tabs"], host_permissions: ["http://127.0.0.1/*"],
}));
let articleRequests = 0;
const server = http.createServer((req, res) => {
  if (req.url.startsWith("/blog/walk")) articleRequests++;
  else if (req.url === "/favicon.ico") { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html>
    <title>写给周末的散步笔记</title><meta property="og:type" content="article">
    <meta name="description" content="关于城市、小店与步行的一篇随记。"><article><h1>散步笔记</h1></article>`);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/blog/walk?from=reader#ending`;
const cache = path.join(process.env.LOCALAPPDATA, "ms-playwright");
const versions = (await readdir(cache)).filter(name => /^chromium-\d+$/.test(name))
  .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
const context = await chromium.launchPersistentContext(await mkdtemp(path.join(results, "favorites-profile-")), {
  executablePath: process.env.CHROMIUM_PATH || path.join(cache, versions[0], "chrome-win64/chrome.exe"),
  headless: true, viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});

async function controlPopup(site, worker) {
  const cdp = await context.newCDPSession(site);
  const popupUrl = new URL("popup.html", worker.url()).href;
  let target;
  await expect.poll(async () => {
    const { targetInfos } = await cdp.send("Target.getTargets");
    target = targetInfos.find(item => item.url === popupUrl);
    return Boolean(target);
  }).toBe(true);
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: false });
  let sequence = 0;
  const commands = new Map();
  cdp.on("Target.receivedMessageFromTarget", event => {
    if (event.sessionId !== sessionId) return;
    const message = JSON.parse(event.message);
    const callbacks = commands.get(message.id);
    if (!callbacks) return;
    if (message.error) callbacks.reject(new Error(message.error.message));
    else callbacks.resolve(message.result);
  });
  async function evaluate(expression) {
    const id = ++sequence;
    const result = new Promise((resolve, reject) => commands.set(id, { resolve, reject }));
    try {
      await cdp.send("Target.sendMessageToTarget", {
        sessionId, message: JSON.stringify({
          id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true },
        }),
      });
      const reply = await result;
      assert.ok(!reply.exceptionDetails, reply.exceptionDetails?.text);
      return reply.result.value;
    } finally { commands.delete(id); }
  }
  return { evaluate, close: () => cdp.send("Target.closeTarget", { targetId: target.targetId }) };
}

async function openPopup(site, worker) {
  await site.bringToFront();
  await expect.poll(async () => {
    try { await worker.evaluate(() => chrome.action.openPopup()); return true; }
    catch (error) {
      if (!error.message.includes("Failed to open popup")) throw error;
      return false;
    }
  }).toBe(true);
  return controlPopup(site, worker);
}

try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const home = await context.newPage();
  await home.goto(new URL("newtab.html", worker.url()).href);
  await home.getByRole("link", { name: "我的收藏" }).click();
  const library = home;
  const cards = library.locator(".card");
  await expect(library.getByRole("heading", { name: "还没有收藏" })).toBeVisible();
  const site = await context.newPage();
  await site.goto(url);
  let popup = await openPopup(site, worker);
  await expect.poll(() => popup.evaluate("document.querySelector('#save-favorite').disabled")).toBe(false);
  await popup.evaluate("document.querySelector('#save-favorite').click()");
  await expect.poll(() => popup.evaluate("document.querySelector('#favorite-status').textContent")).toBe("已添加到我的收藏");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("关于城市、小店与步行的一篇随记。");
  await expect(cards.first().locator(".type-chip")).toHaveText("文章");
  await expect(cards.first().getByRole("link")).toHaveAttribute("href", url);
  await expect.poll(() => popup.evaluate("document.querySelector('#icon-status').textContent")).toMatch(/未获取到图标/);
  assert.equal(articleRequests, 1, "收藏及工具栏预览不应重新请求完整的网页地址");
  await popup.close();
  popup = await openPopup(site, worker);
  await expect.poll(() => popup.evaluate("document.querySelector('#save-favorite').textContent.trim()")).toBe("已收藏此网页");
  const openCollection = context.waitForEvent("page");
  await popup.evaluate("document.querySelector('#open-favorites').click()");
  const second = await openCollection;
  await expect(second.getByRole("heading", { name: /我的收藏/ })).toBeVisible();

  async function add(link, title, note) {
    await library.getByRole("button", { name: "添加收藏" }).click();
    await library.getByLabel("网址", { exact: true }).fill(link);
    await library.getByLabel("标题", { exact: true }).fill(title);
    if (note) await library.getByLabel(/备注/).fill(note);
    await library.getByRole("button", { name: "保存收藏" }).click();
  }
  await add("https://youtu.be/worktab?t=88", "镜头里的城市：周末影像课", "从 1:28 开始看");
  await add("https://example.org/", "灵感资料库", "用来收集版式与配色参考");
  await expect(cards).toHaveCount(3);
  await expect(second.locator(".card")).toHaveCount(3);
  await expect(library.locator("#message")).toBeHidden({ timeout: 6000 });
  await library.mouse.move(8, 8);
  await library.screenshot({ path: path.join(results, "favorites-desktop.png") });
  assert.equal(await library.locator(".grid").evaluate(node =>
    getComputedStyle(node).gridTemplateColumns.split(" ").length), 3);
  await library.getByRole("button", { name: /视频 1/ }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("从 1:28 开始看");
  await library.getByRole("button", { name: /全部 3/ }).click();
  await library.getByRole("searchbox").fill("配色");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("灵感资料库");
  await library.getByRole("searchbox").fill("");
  await library.getByLabel("收藏排序").selectOption("oldest");
  await expect(cards.first()).toContainText("写给周末的散步笔记");
  await library.getByRole("button", { name: "编辑收藏：写给周末的散步笔记" }).click();
  await second.getByRole("button", { name: "编辑收藏：写给周末的散步笔记" }).click();
  await library.getByLabel("标题", { exact: true }).fill("周末阅读");
  await library.getByRole("button", { name: "保存收藏" }).click();
  await second.getByLabel(/备注/).fill("下周重读");
  await second.getByRole("button", { name: "保存收藏" }).click();
  await expect(second.getByRole("link", { name: "周末阅读" })).toBeVisible();
  await expect(library.getByText("下周重读", { exact: true })).toBeVisible();
  const navigation = context.waitForEvent("page");
  await library.getByRole("link", { name: "周末阅读" }).click();
  const opened = await navigation;
  await opened.waitForURL(url);
  await opened.close();
  await library.setViewportSize({ width: 360, height: 780 });
  assert.equal(await library.locator(".grid").evaluate(node =>
    getComputedStyle(node).gridTemplateColumns.split(" ").length), 1);
  assert.ok(await library.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await expect(library.locator("#message")).toBeHidden({ timeout: 6000 });
  await library.mouse.move(8, 8);
  await library.screenshot({ path: path.join(results, "favorites-mobile.png") });
  await library.getByRole("button", { name: "移除收藏：周末阅读" }).click();
  await library.getByRole("button", { name: "取消" }).click();
  await expect(cards).toHaveCount(3);
  await library.getByRole("button", { name: "移除收藏：周末阅读" }).click();
  await library.getByRole("button", { name: "移除收藏", exact: true }).click();
  await expect(second.locator(".card")).toHaveCount(2);
  await library.reload();
  await expect(cards).toHaveCount(2);
  const stored = await worker.evaluate(() => chrome.storage.local.get(["favorites", "document"]));
  assert.equal(stored.favorites.length, 2);
  assert.ok(!JSON.stringify(stored.document ?? {}).includes("灵感资料库"));
  console.log("收藏夹浏览器验收通过：工具栏收藏、卡片、查找、编辑、移除、跨标签页及窄屏");
} finally {
  await context.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
