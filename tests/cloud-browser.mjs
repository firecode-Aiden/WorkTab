import { chromium } from "playwright";
import assert from "node:assert/strict";
import http from "node:http";
import {
  mkdtemp,
  readdir,
  mkdir,
  cp,
  readFile,
  writeFile,
} from "node:fs/promises";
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
// 无界面浏览器无法点击 Chrome 自身的主机授权提示。
// 测试副本仅预先授权本地测试服务，交付目录的 manifest 保持可选权限。
const extension = await mkdtemp(
  path.join(root, "test-results", "cloud-extension-"),
);
await cp(path.join(root, "extension"), extension, { recursive: true });
const manifest = JSON.parse(
  await readFile(path.join(extension, "manifest.json"), "utf8"),
);
manifest.host_permissions = ["http://127.0.0.1/*"];
await writeFile(
  path.join(extension, "manifest.json"),
  JSON.stringify(manifest),
);
let document;
let revision = 0;
let remoteFavorites;
let favoritesRevision = 0;
let badFavorites = false;
let heldFavoritesPut;
let favoritesConflicts = 0;
let heldPut = null;
let externalIconRequests = 0;
let webdavCookieRequests = 0;
let redirectDownloads = false;
let slowDownloadMs = 0;
const signedRequests = [];
const downloadServer = http.createServer((req, res) => {
  signedRequests.push({ method: req.method, authorization: req.headers.authorization, cookie: req.headers.cookie });
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  res.writeHead(200, { 'Content-Type': 'application/json', ETag: '"storage-only-etag"' }).end(JSON.stringify(document));
});
await new Promise(resolve => downloadServer.listen(0, '127.0.0.1', resolve));
const downloadUrl = `http://127.0.0.1:${downloadServer.address().port}/signed/worktab-sync.json`;
const iconImage = await readFile(
  path.join(root, "extension/assets/icon128.png"),
);
const server = http.createServer(async (req, res) => {
  if (req.url === "/svg/") {
    res
      .writeHead(200, { "Content-Type": "text/html" })
      .end('<link rel="icon" href="/svg/icon.svg" type="image/svg+xml">');
    return;
  }
  if (req.url === "/svg/icon.svg") {
    res.writeHead(200, { "Content-Type": "image/svg+xml" })
      .end(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" onload="window.svgExecuted=true">
      <rect width="64" height="64" fill="#111214"/>
      <path d="M18 48V16h15.6C42 16 47 20.2 47 27c0 4.7-2.5 8-6.7 9.6L48 48H37.8l-6.4-9.8h-4V48H18Zm9.4-17h5.1c3.3 0 5-1.3 5-3.8 0-2.4-1.7-3.7-5-3.7h-5.1V31Z" fill="#d8ff5f"/>
      <script>window.svgExecuted=true</script><foreignObject><iframe xmlns="http://www.w3.org/1999/xhtml" src="/external-icon-resource"/></foreignObject>
      <image href="/external-icon-resource"/><style>@import url('/external-icon-resource');</style>
    </svg>`);
    return;
  }
  if (req.url === "/external-icon-resource") {
    externalIconRequests++;
    res.writeHead(200).end("external");
    return;
  }
  if (req.url === "/site/" && req.method === "GET") {
    res
      .writeHead(200, { "Content-Type": "text/html" })
      .end('<link rel="icon" href="/site/broken.png">');
    return;
  }
  if (req.url === "/site/broken.png") {
    res.writeHead(200, { "Content-Type": "image/png" }).end("broken image");
    return;
  }
  if (
    (req.url === "/site/icon.png" || req.url === "/favicon.ico") &&
    req.method === "GET"
  ) {
    res.writeHead(200, { "Content-Type": "image/png" }).end(iconImage);
    return;
  }
  if (req.url === "/empty/") {
    res.writeHead(404).end();
    return;
  }
  if (
    req.headers.authorization !==
    "Basic " + Buffer.from("test-user:test-password").toString("base64")
  ) {
    res.writeHead(401).end();
    return;
  }
  if (req.url === "/dav/" && req.method === "PROPFIND") {
    if (req.headers.cookie) webdavCookieRequests++;
    res.writeHead(207).end("<multistatus/>");
    return;
  }
  if (req.url === "/dav/worktab-favorites.json") {
    const etag = `"favorites-${favoritesRevision}"`;
    assert.equal(req.headers.cookie, undefined);
    if (req.method === "GET") {
      if (badFavorites) res.writeHead(200, { ETag: etag }).end('{"version":1,"records":[null]}');
      else if (remoteFavorites) res.writeHead(200, { ETag: etag }).end(JSON.stringify(remoteFavorites));
      else res.writeHead(404).end();
    } else if (req.method === "PUT") {
      let body = "";
      for await (const chunk of req) body += chunk;
      if (heldFavoritesPut) {
        const gate = heldFavoritesPut;
        heldFavoritesPut = null;
        gate.enter();
        await gate.wait;
      }
      if (remoteFavorites ? req.headers["if-match"] !== `"favorites-${favoritesRevision}"` : req.headers["if-none-match"] !== "*") {
        favoritesConflicts++;
        res.writeHead(412).end();
        return;
      }
      remoteFavorites = JSON.parse(body);
      favoritesRevision++;
      res.writeHead(201).end();
    } else res.writeHead(405).end();
    return;
  }
  if (req.url !== "/dav/worktab-sync.json") {
    res.writeHead(404).end();
    return;
  }
  if (req.method === "GET") {
    if (slowDownloadMs) {
      const delay = slowDownloadMs;
      slowDownloadMs = 0;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
    if (document && req.headers.cookie?.includes('kodUserID=')) {
      webdavCookieRequests++;
      res.writeHead(207, { 'Content-Type': 'application/xml' }).end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response/></d:multistatus>');
      return;
    }
    if (!document) res.writeHead(404).end();
    else if (redirectDownloads) res.writeHead(302, { Location: downloadUrl }).end();
    else
      res
        .writeHead(200, { ETag: `"${revision}"` })
        .end(JSON.stringify(document));
    return;
  }
  if (req.method === "PUT") {
    if (req.headers.cookie) webdavCookieRequests++;
    if (
      (req.headers["if-none-match"] && document) ||
      (req.headers["if-match"] && req.headers["if-match"] !== `"${revision}"`)
    ) {
      res.writeHead(412).end();
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    if (heldPut) {
      const gate = heldPut;
      heldPut = null;
      gate.enter();
      await gate.wait;
    }
    document = JSON.parse(body);
    revision++;
    res.writeHead(201).end();
    return;
  }
  res.writeHead(405).end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/dav/`;
const contexts = [];
const errors = [];
async function device() {
  const profile = await mkdtemp(
    path.join(root, "test-results", "cloud-profile-"),
  );
  const context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
    viewport: { width: 1440, height: 1000 },
  });
  contexts.push(context);
  await context.addCookies([{ name: 'kodUserID', value: 'existing-web-login', url }]);
  const worker =
    context.serviceWorkers()[0] ||
    (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(
    `chrome-extension://${new URL(worker.url()).hostname}/newtab.html`,
  );
  await page.waitForSelector("#shortcuts .shortcut");
  await page.click('[data-action="settings"]');
  await page.click('[data-tab="sync"]');
  await page.fill('#webdav-form [name="url"]', url);
  await page.fill('#webdav-form [name="username"]', "test-user");
  await page.fill('#webdav-form [name="password"]', "test-password");
  await page.click('#webdav-form button[type="submit"]');
  try {
    await page
      .getByText("连接配置已保存，可以测试连接或立即同步", { exact: true })
      .waitFor({ timeout: 10000 });
  } catch (error) {
    console.log(
      "配置失败诊断：",
      await page.locator("#webdav-form .form-error").textContent(),
    );
    console.log(
      "当前权限：",
      await worker.evaluate(() => chrome.permissions.getAll()),
    );
    await page.screenshot({
      path: path.join(root, "test-results", "webdav-failure.png"),
    });
    throw error;
  }
  assert.equal(
    await worker.evaluate(() =>
      chrome.permissions.contains({ origins: ["http://127.0.0.1/*"] }),
    ),
    true,
  );
  return { context, worker, page };
}
async function message(page, payload) {
  const response = await page.evaluate(
    (payload) => chrome.runtime.sendMessage(payload),
    payload,
  );
  assert.equal(response.ok, true, response.error);
  return response.data;
}
async function todo(page, id, text) {
  await message(page, {
    type: "mutate",
    operation: {
      type: "upsert",
      collection: "todos",
      value: { id, text, done: false },
    },
  });
}
try {
  const a = await device();
  const oldUrl = "https://example.org/blog/legacy?q=keep#part";
  await a.worker.evaluate(url => chrome.storage.local.set({ favorites: [{
    id: "old-local-id", url, title: "升级前已收藏", type: "article", note: "保留旧备注",
    description: "保留旧摘要", createdAt: 100,
  }] }), oldUrl);
  await a.page.click("#test-connection");
  await a.page
    .getByText("连接成功，WebDAV 目录可访问", { exact: true })
    .waitFor();
  assert.match(await a.page.locator('#connection-test-result').textContent(), /连接成功.*读写/);
  assert.equal(document, undefined);
  await todo(a.page, "device-a", "设备 A");
  await a.page.click("#sync-now");
  await a.page.getByText("工作台已同步", { exact: true }).waitFor();
  assert.equal(remoteFavorites?.records[0]?.note, "保留旧备注", "升级前的收藏应随现有 WebDAV 配置上传");
  assert.equal(remoteFavorites.records[0].updatedAt, 100);
  assert.equal(document.favorites, undefined, "收藏使用独立云文件");
  assert.equal(webdavCookieRequests, 0, 'WebDAV 请求不能携带云盘网页登录 Cookie');
  assert.ok(!JSON.stringify(document).includes("test-password"));
  console.log(
    "通过：已授权测试主机上的配置保存、只读连接测试、实际后台首次同步与凭据隔离",
  );
  const b = await device();
  const bLibrary = await b.context.newPage();
  await bLibrary.goto(new URL("favorites.html", b.worker.url()).href);
  await bLibrary.getByRole("heading", { name: "还没有收藏" }).waitFor();
  const aLibrary = await a.context.newPage();
  await aLibrary.goto(new URL("favorites.html", a.worker.url()).href);
  const sharedUrl = "https://www.youtube.com/watch?v=fixture#start";
  await message(a.page, { type: "favorites-save", value: { url: sharedUrl, title: "同址设备 A" } });
  await message(b.page, { type: "favorites-save", value: { url: sharedUrl, title: "同址设备 B" } });
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  await bLibrary.getByRole("link", { name: /升级前已收藏/ }).waitFor();
  assert.equal((await message(b.page, { type: "favorites-list" })).items.filter(item => item.url === sharedUrl).length, 1);
  await bLibrary.getByRole("button", { name: "编辑收藏：升级前已收藏" }).click();
  await bLibrary.getByLabel("标题").fill("设备 B 编辑");
  await bLibrary.getByRole("button", { name: "保存收藏" }).click();
  await message(b.page, { type: "sync" });
  await message(a.page, { type: "sync" });
  await aLibrary.getByRole("link", { name: /设备 B 编辑/ }).waitFor();
  await bLibrary.getByRole("button", { name: "移除收藏：设备 B 编辑" }).click();
  await bLibrary.getByRole("button", { name: "移除收藏", exact: true }).click();
  await bLibrary.getByRole("link", { name: /设备 B 编辑/ }).waitFor({ state: "detached" });
  await message(b.page, { type: "sync" });
  assert.ok(remoteFavorites.records.find(item => item.url === oldUrl)?.deleted);
  await message(a.page, { type: "sync" });
  await aLibrary.getByRole("link", { name: /设备 B 编辑/ }).waitFor({ state: "detached" });
  assert.equal((await message(a.page, { type: "favorites-list" })).items.some(item => item.url === oldUrl), false);
  await message(a.page, { type: "favorites-save", value: { url: oldUrl, title: "重新收藏" } });
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  await bLibrary.getByRole("link", { name: /重新收藏/ }).waitFor();
  badFavorites = true;
  const beforeInvalid = structuredClone(remoteFavorites);
  const badSync = await a.page.evaluate(() => chrome.runtime.sendMessage({ type: "sync" }));
  assert.equal(badSync.ok, false);
  assert.match(badSync.error, /收藏夹同步失败.*远端数据无效/);
  assert.deepEqual(remoteFavorites, beforeInvalid);
  await aLibrary.getByRole("link", { name: /重新收藏/ }).waitFor();
  badFavorites = false;
  const changedUrl = "https://example.org/blog/moved#part";
  await aLibrary.getByRole("button", { name: "编辑收藏：重新收藏" }).click();
  await aLibrary.getByLabel("网址", { exact: true }).fill(changedUrl);
  await aLibrary.getByRole("button", { name: "保存收藏" }).click();
  await aLibrary.locator(`a[href=${JSON.stringify(changedUrl)}]`).waitFor();
  const waiting = Promise.withResolvers();
  const resume = Promise.withResolvers();
  heldFavoritesPut = { enter: waiting.resolve, wait: resume.promise };
  const upload = message(a.page, { type: "sync" });
  try {
    await Promise.race([waiting.promise, upload.then(() => assert.fail("未拦截到收藏写入"))]);
    await message(a.page, { type: "favorites-save", value: { url: "https://example.org/during-a", title: "A 写入期间新增" } });
    await message(b.page, { type: "favorites-save", value: { url: "https://example.org/during-b", title: "B 并发写入" } });
    await message(b.page, { type: "sync" });
  } finally {
    resume.resolve();
    await upload;
  }
  assert.equal(favoritesConflicts, 1);
  await message(b.page, { type: "sync" });
  assert.ok(remoteFavorites.records.some(item => item.url === oldUrl && item.deleted));
  await bLibrary.locator(`a[href=${JSON.stringify(changedUrl)}]`).waitFor();
  await aLibrary.getByRole("link", { name: /B 并发写入/ }).waitFor();
  await bLibrary.getByRole("link", { name: /A 写入期间新增/ }).waitFor();
  await aLibrary.close();
  await bLibrary.close();
  console.log("通过：旧收藏迁移、同址去重、双向编辑和删除、并发写入、无效远端保护及卡片实时更新");
  assert.equal(
    (await message(b.page, { type: "state" })).document.todos[0].text,
    "设备 A",
  );
  await todo(b.page, "device-b", "设备 B");
  await todo(a.page, "device-a-extra", "设备 A 新增");
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  await message(a.page, { type: "sync" });
  assert.equal(document.todos.filter((item) => !item.deleted).length, 3);
  console.log("通过：两个独立浏览器配置双向合并");
  slowDownloadMs = Number(process.env.WORKTAB_SLOW_DOWNLOAD_MS || 16000);
  await message(a.page, { type: 'sync' });
  console.log('通过：扩展后台读取超过旧 15 秒限制的慢响应');
  redirectDownloads = true;
  await todo(a.page, 'signed-download', '下载跳转后仍写回原 DAV');
  await message(a.page, { type: 'sync' });
  await message(b.page, { type: 'sync' });
  assert.ok((await message(b.page, { type: 'state' })).document.todos.some(item => item.id === 'signed-download'));
  assert.equal((await message(a.page, { type: 'state' })).syncStatus.protectedWrite, false);
  assert.ok(signedRequests.length >= 2);
  assert.ok(signedRequests.every(item => item.method === 'GET' && !item.authorization && !item.cookie), '跨源下载端不能收到账号密码、Cookie 或 PUT');
  redirectDownloads = false;
  console.log('通过：跨源签名下载跳转、下载端无凭据和 Cookie、上传保留原 DAV 地址、下载 ETag 不用于条件写入');
  await message(a.page, {
    type: "mutate",
    operation: { type: "delete", collection: "todos", id: "device-a" },
  });
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  assert.equal(
    (await message(b.page, { type: "state" })).document.todos.find(
      (item) => item.id === "device-a",
    ).deleted,
    true,
  );
  console.log("通过：跨设备删除同步");
  await message(a.page, { type: 'mutate', operation: { type: 'save-todo-list', value: { id: 'synced-list', name: '项目计划' } } });
  await message(a.page, { type: 'mutate', operation: { type: 'save-todo', value: { id: 'planned-task', text: '云端计划事项', listId: 'synced-list', dueDate: '2026-10-13' } } });
  await message(a.page, { type: 'sync' });
  await message(b.page, { type: 'sync' });
  let syncedTodos = (await message(b.page, { type: 'state' })).document;
  assert.equal(syncedTodos.todoLists.find(item => item.id === 'synced-list').name, '项目计划');
  assert.equal(syncedTodos.todos.find(item => item.id === 'planned-task').dueDate, '2026-10-13');
  assert.equal(syncedTodos.todos.find(item => item.id === 'planned-task').listId, 'synced-list');
  await message(b.page, { type: 'mutate', operation: { type: 'save-todo-list', value: { id: 'synced-list', name: '项目安排' }, editing: true } });
  await message(b.page, { type: 'mutate', operation: { type: 'set-todo-done', id: 'planned-task', done: true } });
  await message(b.page, { type: 'sync' });
  await message(a.page, { type: 'sync' });
  syncedTodos = (await message(a.page, { type: 'state' })).document;
  assert.equal(syncedTodos.todoLists.find(item => item.id === 'synced-list').name, '项目安排');
  assert.equal(syncedTodos.todos.find(item => item.id === 'planned-task').done, true);
  await message(a.page, { type: 'mutate', operation: { type: 'delete-todo-list', id: 'synced-list' } });
  await message(a.page, { type: 'sync' });
  await message(b.page, { type: 'sync' });
  syncedTodos = (await message(b.page, { type: 'state' })).document;
  assert.equal(syncedTodos.todoLists.find(item => item.id === 'synced-list').deleted, true);
  assert.equal(syncedTodos.todos.find(item => item.id === 'planned-task').listId, 'daily');
  await message(b.page, { type: 'mutate', operation: { type: 'clear-completed-todos', ids: ['planned-task'] } });
  await message(b.page, { type: 'sync' });
  await message(a.page, { type: 'sync' });
  assert.equal((await message(a.page, { type: 'state' })).document.todos.find(item => item.id === 'planned-task').deleted, true);
  console.log('通过：待办列表、日期、列表改名、完成状态、删除列表转移及已完成清理双向同步');
  await a.page.keyboard.press("Escape");
  await a.page.click('[data-action="add-shortcut"]');
  await a.page.fill('#shortcut-form [name="name"]', "网站获取测试");
  await a.page.fill(
    '#shortcut-form [name="url"]',
    url.replace("/dav/", "/site/"),
  );
  await a.page
    .locator('#shortcut-form [name="iconType"][value="website"]')
    .check();
  await a.page.click("#fetch-shortcut-icon");
  await a.page.waitForFunction(() =>
    document
      .querySelector("#icon-preview img")
      ?.src.startsWith("data:image/png;base64,"),
  );
  const bitmap = await a.page.locator("#icon-preview img").getAttribute("src");
  assert.equal(await a.page.isChecked('#shortcut-form [name="iconTransparent"]'), true, '网站图标获取成功后默认透明');
  await a.page.uncheck('#shortcut-form [name="iconTransparent"]');
  assert.notEqual(await a.page.locator('#icon-preview .site-icon').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)', '用户仍可手动取消透明');
  await a.page.fill(
    '#shortcut-form [name="url"]',
    url.replace("/dav/", "/svg/"),
  );
  await a.page.click("#fetch-shortcut-icon");
  await a.page.waitForFunction(
    (previous) => {
      const src = document.querySelector("#icon-preview img")?.src;
      return src?.startsWith("data:image/png;base64,") && src !== previous;
    },
    bitmap,
    { timeout: 5000 },
  );
  const fetched = await a.page.locator("#icon-preview img").getAttribute("src");
  assert.equal(await a.page.isChecked('#shortcut-form [name="iconTransparent"]'), true, '重新获取成功也默认透明');
  assert.equal(await a.page.locator('#icon-preview .site-icon').evaluate((node) => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
  const svgResult = await a.page.evaluate(async () => {
    const image = document.querySelector("#icon-preview img");
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    return {
      pixel: Array.from(ctx.getImageData(8, 8, 1, 1).data),
      executed: Boolean(window.svgExecuted),
    };
  });
  assert.deepEqual(svgResult, { pixel: [17, 18, 20, 255], executed: false });
  assert.equal(externalIconRequests, 0);
  console.log("通过：SVG 网站图标转换为 PNG，脚本和外部资源不执行");
  await a.page.uncheck('#shortcut-form [name="iconTransparent"]');
  await a.page.fill('#shortcut-form [name="url"]', "javascript:alert(1)");
  await a.page.click("#fetch-shortcut-icon");
  await a.page
    .getByText("网址只支持 HTTP/HTTPS，且不能包含账号密码", { exact: true })
    .waitFor();
  assert.equal(
    await a.page.locator("#icon-preview img").getAttribute("src"),
    fetched,
  );
  assert.equal(await a.page.isChecked('#shortcut-form [name="iconTransparent"]'), false, '获取失败保留原透明设置');
  await a.page.check('#shortcut-form [name="iconTransparent"]');
  await a.page.fill(
    '#shortcut-form [name="url"]',
    url.replace("/dav/", "/svg/"),
  );
  await a.page.click('#shortcut-form button[type="submit"]');
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  const syncedIcon = (
    await message(b.page, { type: "state" })
  ).document.shortcuts.find((item) => item.name === "网站获取测试");
  assert.equal(syncedIcon.iconType, "website");
  assert.equal(syncedIcon.iconImage, fetched);
  assert.equal(syncedIcon.iconTransparent, true);
  assert.equal(await b.page.locator('#shortcuts').getByLabel('网站获取测试', { exact: true }).locator('.site-icon').evaluate((node) => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
  await b.page
    .locator("#shortcuts")
    .getByLabel("网站获取测试", { exact: true })
    .locator("img")
    .waitFor();
  console.log(
    "通过：网站图标自动获取、获取失败保留现有图标、图片字段与页面跨设备同步",
  );
  await b.page.keyboard.press("Escape");
  const dockA = a.page.locator("#dock");
  const sourceA = a.page
    .locator("#shortcuts")
    .getByLabel("网站获取测试", { exact: true });
  await sourceA.dragTo(dockA);
  await dockA.getByLabel("网站获取测试", { exact: true }).waitFor();
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  await b.page
    .locator("#dock")
    .getByLabel("网站获取测试", { exact: true })
    .waitFor();
  await dockA
    .getByLabel("网站获取测试", { exact: true })
    .dragTo(a.page.locator("#section-title"));
  await dockA
    .getByLabel("网站获取测试", { exact: true })
    .waitFor({ state: "hidden" });
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  await b.page
    .locator("#dock")
    .getByLabel("网站获取测试", { exact: true })
    .waitFor({ state: "hidden" });
  const retained = (
    await message(b.page, { type: "state" })
  ).document.shortcuts.find((item) => item.name === "网站获取测试");
  assert.equal(retained.deleted, false);
  assert.equal(retained.pinned, false);
  assert.equal(retained.iconImage, fetched);
  console.log("通过：拖入与拖出 Dock 通过 WebDAV 同步，网站及图片保留");
  const calendarA = a.page.locator(
    '#shortcuts [data-layout-item="widget-calendar"]',
  );
  const websiteA = a.page
    .locator("#shortcuts .shortcut")
    .filter({ has: a.page.getByLabel("网站获取测试", { exact: true }) });
  const websiteBox = await websiteA.boundingBox();
  await calendarA
    .locator(".widget-drag")
    .dragTo(websiteA, {
      targetPosition: { x: websiteBox.width - 3, y: websiteBox.height / 2 },
    });
  await a.page.waitForFunction(() => {
    const nodes = [
      ...document.querySelectorAll("#shortcuts>[data-layout-item]"),
    ].map((node) => node.dataset.layoutItem);
    return nodes.indexOf("widget-calendar") === nodes.length - 1;
  });
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  const stateA = await message(a.page, { type: "state" });
  const stateB = await message(b.page, { type: "state" });
  assert.equal(
    stateA.document.widgets.find((item) => item.id === "widget-calendar").order,
    stateB.document.widgets.find((item) => item.id === "widget-calendar").order,
  );
  await a.page
    .locator('#shortcuts [data-layout-item="widget-stock"] .widget-drag')
    .dragTo(a.page.locator('#categories [data-id="tools"]'));
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  await b.page.locator('#categories [data-id="tools"]').click();
  await b.page
    .locator('#shortcuts [data-layout-item="widget-stock"]')
    .waitFor();
  await a.page
    .locator('#shortcuts [data-layout-item="widget-manage"] .widget-edit')
    .click();
  await a.page.click("#remove-widget");
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  assert.equal(
    (await message(b.page, { type: "state" })).document.widgets.find(
      (item) => item.id === "widget-manage",
    ).deleted,
    true,
  );
  await a.page.click('[data-action="add-widgets"]');
  await a.page.click('[data-add-widget="manage"]');
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  assert.equal(
    (await message(b.page, { type: "state" })).document.widgets.find(
      (item) => item.id === "widget-manage",
    ).deleted,
    false,
  );
  assert.equal(
    (await message(b.page, { type: "state" })).document.widgets.find(
      (item) => item.id === "widget-manage",
    ).categoryId,
    "home",
    "主页添加的组件通过 WebDAV 保持主页归属",
  );
  await b.page.locator('#categories [data-id="work"]').click();
  assert.equal(await b.page.locator('#shortcuts [data-layout-item="widget-manage"]').count(), 0);
  await b.page.locator('#categories [data-id="home"]').click();
  await b.page.locator('#shortcuts [data-layout-item="widget-manage"]').waitFor();
  console.log("通过：组件与网站混排顺序、分类移动、移除与恢复经 WebDAV 同步");
  const folderSite = (await message(a.page, { type: "state" })).document.shortcuts.find((item) => item.name === "网站获取测试");
  await message(a.page, { type: "mutate", operation: { type: "save-folder", value: {
    id: "cloud-folder", name: "同步分组", categoryId: "home", pinned: true,
    memberIds: [folderSite.id, "chatgpt"],
  } } });
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  await b.page.locator('#shortcuts [data-layout-item="cloud-folder"]').waitFor();
  assert.equal(await b.page.locator(`#shortcuts [data-layout-item="${folderSite.id}"]`).count(), 0);
  await b.page.locator('#shortcuts [data-layout-item="cloud-folder"] [data-action="open-folder"]').click();
  await b.page.locator(`#folder-content [data-layout-item="${folderSite.id}"] img`).waitFor();
  assert.equal((await message(b.page, { type: "state" })).document.shortcuts.find((item) => item.id === folderSite.id).iconImage, fetched);
  await b.page.keyboard.press("Escape");
  await message(b.page, { type: "mutate", operation: { type: "save-folder", value: {
    id: "cloud-folder", name: "改名同步", categoryId: "tools", pinned: true,
    memberIds: [folderSite.id, "chatgpt"],
  } } });
  await message(b.page, { type: "sync" });
  await message(a.page, { type: "sync" });
  assert.equal((await message(a.page, { type: "state" })).document.folders.find((item) => item.id === "cloud-folder").name, "改名同步");
  await message(a.page, { type: "mutate", operation: { type: "dissolve-folder", id: "cloud-folder" } });
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  await b.page.locator('#shortcuts [data-layout-item="cloud-folder"]').waitFor({ state: "hidden" });
  await b.page.locator(`#shortcuts [data-layout-item="${folderSite.id}"]`).waitFor();
  const releasedSite = (await message(b.page, { type: "state" })).document.shortcuts.find((item) => item.id === folderSite.id);
  assert.equal(releasedSite.categoryId, "tools");
  assert.equal(releasedSite.folderId, "");
  assert.equal(releasedSite.iconImage, fetched);
  console.log("通过：跨设备分组创建、成员图片、改名及分类、固定与解散同步，网站继续保留");
  await a.page.click('[data-action="settings"]');
  await a.page.setInputFiles(
    "#background-upload",
    path.join(root, "extension/assets/icon128.png"),
  );
  await a.page
    .getByText("背景已准备好，点击「保存设置」应用。", { exact: true })
    .waitFor();
  await a.page.click('#appearance-form button[type="submit"]');
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  assert.match(
    (await message(b.page, { type: "state" })).document.settings
      .customBackground,
    /^data:image\/jpeg;base64,/,
  );
  console.log("通过：自定义背景压缩与云同步");
  const backgroundAttribution = {id:'bing:cloud-test',title:'云端壁纸',credit:'© 测试摄影师',url:'https://www.bing.com/search?q=wallpaper'};
  await message(a.page, {type:'mutate',operation:{type:'settings',value:{backgroundAttribution}}});
  await message(a.page, {type:'sync'});
  await message(b.page, {type:'sync'});
  assert.deepEqual((await message(b.page, {type:'state'})).document.settings.backgroundAttribution,backgroundAttribution);
  assert.equal(document.settings.backgroundAttribution.title,'云端壁纸');
  console.log('通过：在线壁纸出处和压缩背景经实际 WebDAV 传输保留');
  await todo(a.page, "before-flight", "同步前的修改");
  let entered;
  const whenEntered = new Promise((resolve) => {
    entered = resolve;
  });
  let release;
  heldPut = {
    enter: entered,
    wait: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const inFlight = message(a.page, { type: "sync" });
  await whenEntered;
  await todo(a.page, "during-flight", "网络等待期间的修改");
  release();
  await inFlight;
  assert.ok(
    (await message(a.page, { type: "state" })).document.todos.some(
      (item) => item.id === "during-flight",
    ),
  );
  await message(a.page, { type: "sync" });
  assert.ok(document.todos.some((item) => item.id === "during-flight"));
  console.log("通过：网络等待期间本地修改保留，并在后续同步上传");
  await message(a.page, { type: "mutate", operation: { type: "upsert", collection: "widgets", value: {
    id: "widget-weather", type: "weather", categoryId: "tools", order: 50, pinned: true,
    location: { name: "香港", latitude: 22.27832, longitude: 114.17469 },
  } } });
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  let weather = (await message(b.page, { type: "state" })).document.widgets.find(item => item.type === "weather");
  assert.equal(weather.location.name, "香港");
  assert.equal(weather.categoryId, "tools");
  assert.equal(weather.pinned, true);
  await message(b.page, { type: "mutate", operation: { type: "upsert", collection: "widgets", value: {
    ...weather, location: { name: "北京", latitude: 39.9, longitude: 116.4 },
  } } });
  await message(b.page, { type: "sync" });
  await message(a.page, { type: "sync" });
  weather = (await message(a.page, { type: "state" })).document.widgets.find(item => item.type === "weather");
  assert.equal(weather.location.name, "北京");
  await message(a.page, { type: "mutate", operation: { type: "add-category-membership", id: folderSite.id, categoryId: "work" } });
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  const multiSite = (await message(b.page, { type: "state" })).document.shortcuts.find(item => item.id === folderSite.id);
  assert.ok(multiSite.categoryIds.includes("work"));
  assert.ok(multiSite.categoryIds.includes("home"));
  assert.ok(multiSite.categoryIds.includes("tools"));
  await message(b.page, { type: "mutate", operation: { type: "upsert", collection: "shortcuts", value: {
    ...multiSite, categoryIds: ["home", "tools"], categoryId: "tools",
  } } });
  await message(b.page, { type: "sync" });
  await message(a.page, { type: "sync" });
  assert.deepEqual((await message(a.page, { type: "state" })).document.shortcuts.find(item => item.id === folderSite.id).categoryIds, ["home", "tools"]);
  await message(a.page, { type: "mutate", operation: { type: "delete-category", id: "tools" } });
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  const afterDelete = (await message(b.page, { type: "state" })).document;
  assert.equal(afterDelete.categories.find(item => item.id === "tools").deleted, true);
  assert.equal(afterDelete.widgets.find(item => item.type === "weather").categoryId, "home");
  assert.equal(afterDelete.widgets.find(item => item.type === "weather").location.name, "北京");
  assert.equal(afterDelete.shortcuts.find(item => item.id === folderSite.id).categoryId, "home");
  console.log("通过：天气地点更换、组件分类和固定、多分类归属增减双向同步，分类删除保留其余归属");
  await a.page.keyboard.press('Escape');
  await a.page.locator('#categories [data-id="home"]').click();
  await a.page.locator(`#shortcuts [data-shortcut-id="${folderSite.id}"]`).click({ button: "right" });
  await a.page.check('#shortcut-form [name="iconType"][value="upload"]');
  await a.page.setInputFiles('#shortcut-icon-upload', {
    name: "uploaded.svg", mimeType: "image/svg+xml",
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><rect width="200" height="200" fill="#00ff00"/><rect x="200" width="200" height="200" fill="#ff9900"/></svg>'),
  });
  await a.page.locator('#icon-crop-dialog[open]').waitFor();
  await a.page.click('#icon-crop-fill');
  await a.page.locator('#icon-crop-canvas').focus();
  for (let i = 0; i < 6; i++) await a.page.keyboard.press('Shift+ArrowRight');
  await a.page.click('#icon-crop-apply');
  const uploadedCrop = await a.page.locator('#icon-preview img').getAttribute('src');
  assert.match(uploadedCrop, /^data:image\/png;base64,/);
  await a.page.click('#shortcut-form [type="submit"]');
  await message(a.page, { type: "sync" });
  await message(b.page, { type: "sync" });
  const syncedCrop = (await message(b.page, { type: "state" })).document.shortcuts.find(item => item.id === folderSite.id);
  assert.equal(syncedCrop.iconType, 'upload');
  assert.equal(syncedCrop.iconImage, uploadedCrop);
  assert.equal(syncedCrop.iconTransparent, true);
  await b.page.locator('#categories [data-id="home"]').click();
  const cropImage = b.page.locator(`#shortcuts [data-shortcut-id="${folderSite.id}"] img`);
  await b.page.waitForFunction(expected => [...document.querySelectorAll('#shortcuts img')].some(img => img.src === expected), uploadedCrop);
  assert.deepEqual(await cropImage.evaluate(async image => {
    await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
    return [...ctx.getImageData(96, 64, 1, 1).data];
  }), [0, 255, 0, 255]);
  console.log("通过：上传 SVG 裁剪后转换为 PNG，裁剪像素和透明设置经 WebDAV 同步至第二台设备");
  const config = (await message(a.page, { type: "state" })).webdav;
  await message(a.page, {
    type: "configure",
    config: { ...config, enabled: true },
  });
  await todo(a.page, "automatic", "自动同步");
  const deadline = Date.now() + 15000;
  while (
    !document.todos.some((item) => item.id === "automatic") &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(document.todos.some((item) => item.id === "automatic"));
  const alarms = await a.worker.evaluate(() => chrome.alarms.getAll());
  assert.ok(alarms.some((alarm) => alarm.name === "worktab-periodic"));
  const autoUrl = "https://example.org/test/favorites-auto";
  await message(a.page, { type: "favorites-save", value: { url: autoUrl, title: "自动同步收藏" } });
  assert.ok(await a.worker.evaluate(() => chrome.alarms.get("worktab-change")));
  const favoritesDeadline = Date.now() + 15000;
  while (!remoteFavorites.records.some(item => item.url === autoUrl) && Date.now() < favoritesDeadline)
    await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(remoteFavorites.records.some(item => item.url === autoUrl));
  console.log("通过：本地修改触发自动同步，后台周期闹钟已创建");
  await message(a.page, {
    type: "configure",
    config: { ...config, password: "incorrect", enabled: false },
  });
  const failure = await a.page.evaluate(() =>
    chrome.runtime.sendMessage({ type: "sync" }),
  );
  assert.equal(failure.ok, false);
  assert.match(failure.error, /账号或密码/);
  assert.equal(
    (await message(a.page, { type: "state" })).syncStatus.phase,
    "error",
  );
  await a.page.click('[data-action="settings"]');
  await a.page.click('[data-tab="sync"]');
  await a.page.click('#test-connection');
  await a.page.waitForFunction(() => document.querySelector('#connection-test-result').textContent.includes('连接测试失败'));
  assert.match(await a.page.locator('#connection-test-result').textContent(), /账号或密码/);
  await a.page.screenshot({ path: path.join(root, 'test-results', 'webdav-error-feedback.png') });
  assert.equal(webdavCookieRequests, 0, '连接测试、文件读取与上传均不携带网页登录 Cookie');
  assert.deepEqual(errors, []);
  console.log("通过：真实后台认证错误状态、连接测试面板持久错误结果、所有 WebDAV 请求 Cookie 隔离，页面无脚本错误");
} finally {
  await Promise.all(contexts.map((context) => context.close()));
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => downloadServer.close(resolve));
}
