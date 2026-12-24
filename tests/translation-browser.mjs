import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium, expect } from "playwright/test";

const root = path.resolve(import.meta.dirname, "..");
const results = path.join(root, "test-results");
const received = [];
let secondBatchFailures = 4;
let disconnectNewParagraph = true;
let startedSlow;
const slowStarted = new Promise(resolve => { startedSlow = resolve; });
const pageHtml = `<!doctype html><html><head><title>Translation fixture</title>
<meta name="description" content="Article fixture description">
<meta property="og:type" content="article">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'">
<link rel="stylesheet" href="/fixture.css">
</head><body><h1>Test article</h1>
<article><p id="intro">First <a href="#end">linked</a><br>paragraph.</p>
${Array.from({ length: 18 }, (_, index) => `<p>Paragraph ${index + 1} for the article.</p>`).join("")}
<p id="end">Last paragraph.</p><div id="mixed">Intro line.<p>Nested line.</p>Closing line.</div></article>
<p hidden>Hidden secret</p><p class="visually-hidden">Clipped secret</p>
<p class="zero-size">Zero size secret</p><p contenteditable="true">Editable secret</p>
<form><label>Private form <input value="Private value"></label></form>
<pre>Code sample</pre><div translate="no">No translation please</div>`;
const server = http.createServer(async (req, res) => {
  if (req.url === "/fixture.css") {
    res.writeHead(200, { "Content-Type": "text/css" }).end(`
      .visually-hidden { position:absolute; clip:rect(0,0,0,0); }
      .zero-size { width:0; height:0; overflow:hidden; }
    `);
    return;
  }
  if (req.url !== "/v1/chat/completions") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(pageHtml);
    return;
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  const items = JSON.parse(body.messages[1].content);
  received.push({ auth: req.headers.authorization, cookie: req.headers.cookie, body, items });
  if (items.some(({ text }) => text === "Wait for the model.")) {
    startedSlow();
    await new Promise(resolve => setTimeout(resolve, 700));
  }
  if (secondBatchFailures > 0 && items.some(({ text }) => text === "Paragraph 9 for the article.")) {
    secondBatchFailures--;
    res.writeHead(429).end("server private details");
    return;
  }
  if (disconnectNewParagraph && items.some(({ text }) => text === "New paragraph.")) {
    disconnectNewParagraph = false;
    res.writeHead(200, { "Content-Type": "application/json", "Content-Length": 512 }).write("{");
    await new Promise(resolve => setTimeout(resolve, 30));
    res.destroy();
    return;
  }
  if (items.some(({ text }) => text === "Cancel while retrying.")) {
    res.writeHead(503, { "Retry-After": "2" }).end();
    return;
  }
  const content = JSON.stringify(items.map(({ id, text }) => ({ id, text: `译文：${text} <b>literal</b>` })));
  res.writeHead(200, { "Content-Type": "application/json" })
    .end(JSON.stringify({ choices: [{ message: { content } }] }));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const siteOrigin = `http://localhost:${server.address().port}`;
await mkdir(results, { recursive: true });
const extension = await mkdtemp(path.join(results, "translation-extension-"));
await cp(path.join(root, "extension"), extension, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(extension, "manifest.json"), "utf8"));
assert.equal(manifest.host_permissions, undefined, "正式扩展不应预设全站权限");
// 无头环境不会操作 Chrome 系统授权窗口；测试副本预授权，实际走配置、注册和请求流程。
await writeFile(path.join(extension, "manifest.json"), JSON.stringify({
  ...manifest, host_permissions: manifest.optional_host_permissions,
}));
const cache = path.join(process.env.LOCALAPPDATA, "ms-playwright");
const versions = (await readdir(cache)).filter(name => /^chromium-\d+$/.test(name)).sort(
  (a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]),
);
const context = await chromium.launchPersistentContext(await mkdtemp(path.join(results, "translation-profile-")), {
  executablePath: process.env.CHROMIUM_PATH || path.join(cache, versions[0], "chrome-win64/chrome.exe"),
  headless: true,
  ignoreDefaultArgs: ["--disable-back-forward-cache"],
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});

async function widgetControls(page) {
  const cdp = await context.newCDPSession(page);
  // 生产代码使用封闭 Shadow DOM；通过 Chromium 的无障碍树定位实际控件。
  async function find(role, name) {
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    return nodes.find(node => !node.ignored && node.role?.value === role &&
      (name === undefined || node.name?.value === name));
  }
  async function inspect(role, name, fn) {
    const node = await find(role, name);
    if (!node?.backendDOMNodeId) return null;
    const { object } = await cdp.send("DOM.resolveNode", { backendNodeId: node.backendDOMNodeId });
    try {
      const { result, exceptionDetails } = await cdp.send("Runtime.callFunctionOn", {
        objectId: object.objectId, functionDeclaration: fn.toString(), returnByValue: true,
      });
      assert.ok(!exceptionDetails, exceptionDetails?.text);
      return result.value;
    } finally {
      await cdp.send("Runtime.releaseObject", { objectId: object.objectId }).catch(() => {});
    }
  }
  async function box(role, name) {
    return inspect(role, name, function () {
      const { x, y, width, height } = this.getBoundingClientRect();
      return { x, y, width, height };
    });
  }
  return {
    inspect, box,
    hasButton: async name => Boolean(await find("button", name)),
    progress: () => inspect("progressbar", "网页翻译进度", function () {
      return { value: this.getAttribute("aria-valuenow"), width: this.getBoundingClientRect().width };
    }),
    text: (name = "翻译状态") => inspect("status", name, function () { return this.textContent; }),
    async click(name) {
      await expect.poll(() => box("button", name)).toBeTruthy();
      const bounds = await box("button", name);
      await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    },
  };
}

try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const home = await context.newPage();
  const site = await context.newPage();
  await site.goto(`${siteOrigin}/article?private=1`);
  const ui = await widgetControls(site);
  const hasTrigger = () => ui.hasButton("WorkTab 网页工具");
  await expect.poll(hasTrigger).toBe(false);
  await home.goto(new URL("newtab.html", worker.url()).href);
  await home.getByRole("button", { name: "打开设置" }).click();
  await home.getByRole("tab", { name: "网页工具" }).click({ timeout: 2500 });
  const saveSettings = home.getByRole("button", { name: "保存网页工具设置" });
  await home.getByLabel("显示网页悬浮工具").check();
  await saveSettings.click();
  await expect(home.getByRole("status").filter({ hasText: "已保存" })).toBeVisible();
  await site.reload();
  await expect.poll(hasTrigger).toBe(true);
  await ui.click("WorkTab 网页工具");
  for (const action of ["添加收藏", "添加快捷方式", "全文翻译"]) {
    await expect.poll(() => ui.hasButton(action)).toBe(true);
  }
  await site.keyboard.press("Escape");
  await expect.poll(() => ui.hasButton("全文翻译")).toBe(false);
  await ui.click("WorkTab 网页工具");
  const configure = context.waitForEvent("page");
  await ui.click("全文翻译");
  const setup = await configure;
  await expect(setup.getByRole("tab", { name: "网页工具" })).toHaveAttribute("aria-selected", "true");
  await setup.close();
  assert.equal(received.length, 0, "打开菜单和翻译设置不应请求模型");
  await ui.inspect("button", "添加收藏", function () { this.click(); });
  assert.equal((await worker.evaluate(() => chrome.storage.local.get("favorites"))).favorites, undefined);
  await ui.click("添加收藏");
  await expect.poll(() => ui.text("保存结果")).toBe("已添加到收藏夹");
  const target = site.url();
  const readSaved = () => worker.evaluate(async url => {
    const { favorites, document } = await chrome.storage.local.get(["favorites", "document"]);
    return {
      favorites: (favorites || []).filter(item => item.url === url),
      shortcuts: (document?.shortcuts || []).filter(item => !item.deleted && item.url === url),
    };
  }, target);
  assert.equal((await readSaved()).shortcuts.length, 0);
  await ui.click("添加收藏");
  await expect.poll(() => ui.text("保存结果")).toBe("此网页已在收藏夹");
  await ui.click("添加快捷方式");
  await expect.poll(() => ui.text("保存结果")).toBe("已添加到默认分类");
  await ui.click("添加快捷方式");
  await expect.poll(() => ui.text("保存结果")).toBe("此网页已有快捷方式");
  const saved = await readSaved();
  assert.equal(saved.favorites.length, 1);
  assert.equal(saved.favorites[0].type, "article");
  assert.equal(saved.favorites[0].description, "Article fixture description");
  assert.equal(saved.shortcuts.length, 1);
  assert.equal(saved.shortcuts[0].name, "Translation fixture");
  assert.deepEqual(saved.shortcuts[0].categoryIds, ["home"]);
  assert.equal(received.length, 0, "保存网页不应请求模型");
  const favorites = await context.newPage();
  await favorites.goto(new URL("favorites.html", worker.url()).href);
  await expect(favorites.getByRole("link", { name: /Translation fixture/ })).toHaveAttribute("href", target);
  await favorites.close();
  await home.getByLabel("API 地址").fill(`${origin}/v1`);
  await home.getByLabel("模型名称").fill("fixture-model");
  await home.getByLabel("API Key").fill("fixture-key");
  await home.getByRole("button", { name: "测试连接" }).click();
  await expect(home.getByRole("status").filter({ hasText: "连接成功" })).toBeVisible();
  assert.equal(received.length, 1);
  assert.deepEqual(received[0].items, [{ id: 0, text: "Hello, world!" }]);
  await home.getByLabel("启用网页翻译").check();
  await saveSettings.click();
  await expect(home.getByRole("status").filter({ hasText: "已保存" })).toBeVisible();
  const stored = await worker.evaluate(() => chrome.storage.local.get(["document", "translationConfig"]));
  assert.equal(stored.translationConfig.apiKey, "fixture-key");
  assert.ok(!JSON.stringify(stored.document || "").includes("fixture-key"));
  await site.reload();
  await expect.poll(hasTrigger).toBe(true);
  assert.notEqual(await ui.inspect("button", "WorkTab 网页工具", function () { return getComputedStyle(this).borderRadius; }), "50%");
  assert.equal(await site.locator("worktab-translation-widget").evaluate(node => node.shadowRoot), null);
  await ui.click("WorkTab 网页工具");
  await expect.poll(() => ui.hasButton("全文翻译")).toBe(true);
  const viewport = site.viewportSize();
  await site.screenshot({
    path: path.join(results, "page-tools.png"),
    clip: { x: viewport.width - 282, y: viewport.height - 330, width: 282, height: 330 },
  });
  await ui.inspect("button", "全文翻译", function () { this.click(); });
  await expect.poll(() => ui.hasButton("全文翻译")).toBe(true);
  assert.equal(received.length, 1, "打开菜单不应上传网页内容");
  await context.addCookies([{ name: "private", value: "value", url: origin, sameSite: "Strict" }]);
  assert.equal(await ui.progress(), null);
  await ui.click("全文翻译");
  const intro = site.locator("#intro");
  const translations = site.locator("[data-worktab-translation]");
  await expect.poll(ui.text).toMatch(/自动重试 [1-3]\/3/);
  const triggerBox = await ui.box("button", "WorkTab 网页工具");
  const partialProgress = await ui.progress();
  assert.equal(partialProgress?.value, "33");
  assert.ok(partialProgress.width > triggerBox.width, "轮廓应绘制在按钮外围");
  await ui.click("WorkTab 网页工具");
  assert.equal(await ui.progress().then(progress => progress?.value), "33", "菜单收起后继续显示进度");
  await site.screenshot({
    path: path.join(results, "translation-progress.png"),
    clip: { x: viewport.width - 90, y: viewport.height - 90, width: 90, height: 90 },
  });
  await ui.click("WorkTab 网页工具");
  await expect.poll(ui.text).toMatch(/429.*已自动重试 3 次/);
  assert.equal(await ui.progress(), null);
  assert.equal(received.filter(call => call.items.some(({ text }) => text === "Paragraph 9 for the article.")).length, 4);
  await expect(intro.getByRole("link", { name: "linked" })).toHaveAttribute("href", "#end");
  await expect(intro.locator("[data-worktab-translation]")).toHaveText("译文：First linked paragraph. <b>literal</b>");
  await expect(intro.locator("[data-worktab-translation] b")).toHaveCount(0);
  const partialCount = await translations.count();
  assert.ok(partialCount > 0 && partialCount < 24);
  await ui.click("继续翻译");
  await expect(translations).toHaveCount(24);
  await expect.poll(ui.text).toMatch(/已翻译 24 段/);
  assert.equal(await ui.progress(), null);
  const sentText = received.flatMap(item => item.items).map(({ text }) => text);
  assert.equal(sentText.filter(text => text === "First linked paragraph.").length, 1);
  assert.deepEqual(sentText.slice(-3), ["Intro line.", "Nested line.", "Closing line."]);
  assert.deepEqual(await site.locator("#mixed [data-worktab-translation]").allTextContents(), [
    "译文：Intro line. <b>literal</b>", "译文：Nested line. <b>literal</b>", "译文：Closing line. <b>literal</b>",
  ]);
  for (const call of received) {
    assert.equal(call.auth, "Bearer fixture-key");
    assert.equal(call.cookie, undefined);
    assert.equal(call.body.model, "fixture-model");
    assert.doesNotMatch(JSON.stringify(call.body),
      /private=1|Hidden secret|Clipped secret|Zero size secret|Editable secret|Private form|Private value|Code sample|No translation please/);
  }
  await site.screenshot({ path: path.join(results, "translation-webpage.png") });
  await home.screenshot({ path: path.join(results, "translation-settings.png") });
  await site.setViewportSize({ width: 390, height: 670 });
  const box = await ui.box("region", "WorkTab 网页工具");
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390, "窄窗口译文菜单应位于视口内");
  await site.screenshot({ path: path.join(results, "page-tools-mobile.png") });
  await site.locator("article").evaluate(node => node.insertAdjacentHTML("beforeend", "<p>New paragraph.</p>"));
  await ui.click("翻译新增内容");
  await expect(translations).toHaveCount(25);
  assert.deepEqual(received.at(-1).items, [{ id: 0, text: "New paragraph." }]);
  assert.equal(received.filter(({ items }) => items.some(({ text }) => text === "New paragraph.")).length, 2);
  await site.locator("article").evaluate(node => node.insertAdjacentHTML("beforeend", "<p>Wait for the model.</p>"));
  await ui.click("翻译新增内容");
  await slowStarted;
  await ui.click("停止翻译");
  assert.equal(await ui.progress(), null);
  await ui.click("恢复原文");
  await expect.poll(() => ui.hasButton("全文翻译")).toBe(true);
  await site.waitForTimeout(800);
  await expect(translations).toHaveCount(0);
  await expect(intro).toHaveText("First linked paragraph.", { useInnerText: true });
  await site.locator("article").evaluate(node => node.insertAdjacentHTML("beforeend", "<p>Cancel while retrying.</p>"));
  await ui.click("全文翻译");
  await expect.poll(ui.text).toMatch(/自动重试 1\/3/);
  await ui.click("停止翻译");
  assert.equal(await ui.progress(), null);
  await site.waitForTimeout(2150);
  assert.equal(received.filter(({ items }) => items.some(({ text }) => text === "Cancel while retrying.")).length, 1);
  const settingsOpened = context.waitForEvent("page");
  await ui.click("翻译设置");
  const linkedSettings = await settingsOpened;
  await expect(linkedSettings.getByRole("tab", { name: "网页工具" })).toHaveAttribute("aria-selected", "true");
  const cached = await context.newPage();
  await cached.goto(`${siteOrigin}/cached`);
  await cached.evaluate(() => window.addEventListener("pageshow", event => {
    document.documentElement.dataset.fromCache = String(event.persisted);
  }));
  const cachedUI = await widgetControls(cached);
  await cachedUI.click("WorkTab 网页工具");
  await cachedUI.click("全文翻译");
  await expect(cached.locator("[data-worktab-translation]")).toHaveCount(24);
  await cached.goto(`${siteOrigin}/away`);
  await home.getByLabel("目标语言").selectOption("ja");
  await saveSettings.click();
  await expect.poll(() => worker.evaluate(async () =>
    (await chrome.storage.local.get("translationConfig")).translationConfig.language)).toBe("ja");
  await cached.goBack({ waitUntil: "commit" });
  await expect(cached.locator("html")).toHaveAttribute("data-from-cache", "true");
  await expect(cached.locator("[data-worktab-translation]")).toHaveCount(0);
  await home.getByLabel("启用网页翻译").uncheck();
  await saveSettings.click();
  await expect(home.getByRole("status").filter({ hasText: "已保存" })).toBeVisible();
  await expect.poll(hasTrigger).toBe(true);
  await expect.poll(() => ui.hasButton("添加收藏")).toBe(true);
  await home.getByLabel("显示网页悬浮工具").uncheck();
  await saveSettings.click();
  await expect.poll(hasTrigger).toBe(false);
  await home.getByLabel("显示网页悬浮工具").check();
  await saveSettings.click();
  await expect.poll(hasTrigger).toBe(true);
  // Chrome 的真实站点访问设置：只留下带端口的 API 权限，撤销当前已注入网页的访问权限。
  const extensionsPage = await context.newPage();
  await extensionsPage.goto("chrome://extensions/");
  const extensionId = new URL(worker.url()).hostname;
  await extensionsPage.evaluate(async ({ id, apiPermission }) => {
    await chrome.developerPrivate.updateExtensionConfiguration({
      extensionId: id, hostAccess: "ON_SPECIFIC_SITES",
    });
    await chrome.developerPrivate.addHostPermission(id, apiPermission);
  }, { id: extensionId, apiPermission: `${origin}/*` });
  assert.deepEqual(await worker.evaluate(async ({ sitePermission, apiPermission }) => [
    await chrome.permissions.contains({ origins: [sitePermission] }),
    await chrome.permissions.contains({ origins: [apiPermission] }),
  ], { sitePermission: `${siteOrigin}/*`, apiPermission: `${origin}/*` }), [false, true]);
  await site.bringToFront();
  await expect.poll(hasTrigger).toBe(false);
  const requestsAfterRevocation = received.length;
  await home.getByRole("button", { name: "测试连接" }).click();
  await expect(home.getByRole("status").filter({ hasText: "连接成功" })).toBeVisible();
  assert.equal(received.length, requestsAfterRevocation + 1);
  assert.deepEqual(received.at(-1).items, [{ id: 0, text: "Hello, world!" }]);
  await site.reload();
  await expect.poll(hasTrigger).toBe(false);
  console.log("网页工具浏览器验证通过：收藏、快捷方式、双语翻译、进度轮廓、自动重试、停止、恢复和权限撤销");
} finally {
  await context.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
