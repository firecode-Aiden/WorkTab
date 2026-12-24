import { chromium } from "playwright";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdir, mkdtemp, readdir, readFile, writeFile, cp } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const manifest = JSON.parse(await readFile(path.join(root, "extension/manifest.json"), "utf8"));
assert.equal(manifest.action.default_popup, "popup.html", "工具栏点击应打开弹窗");
assert.ok(manifest.permissions.includes("activeTab"));
const server = http.createServer((req, res) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#1668dc"/><circle cx="32" cy="32" r="18" fill="white"/></svg>';
  if (req.url === '/slow.svg') setTimeout(() => res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(svg), 400);
  else if (req.url === "/favicon.svg") res.writeHead(200, { "Content-Type": "image/svg+xml" }).end(svg);
  else if (req.url === "/favicon.ico" || req.url === "/missing.svg") res.writeHead(404).end();
  else {
    let icon = '/favicon.svg';
    if (req.url.startsWith('/no-icon')) icon = '/missing.svg';
    if (req.url.startsWith('/slow-save')) icon = '/slow.svg';
    if (req.url.startsWith('/cdn-icon')) icon = `http://localhost:${server.address().port}/favicon.svg`;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<title>弹窗测试网页</title><link rel="icon" href="${icon}"><h1>当前网页</h1>`);
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
await mkdir(path.join(root, "test-results"), { recursive: true });
const cache = path.join(process.env.LOCALAPPDATA, "ms-playwright");
const versions = (await readdir(cache)).filter(name => /^chromium-\d+$/.test(name)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const executablePath = process.env.CHROMIUM_PATH || path.join(cache, versions[0], "chrome-win64/chrome.exe");
// openPopup() 不会授予 activeTab；测试副本预授权本地网页，交付 manifest 保留 activeTab。
const extension = await mkdtemp(path.join(root, "test-results/popup-extension-"));
await cp(path.join(root, "extension"), extension, { recursive: true });
await writeFile(path.join(extension, 'manifest.json'), JSON.stringify({ ...manifest, permissions: [...manifest.permissions, 'tabs'], host_permissions: ['http://127.0.0.1/*'] }));
const context = await chromium.launchPersistentContext(await mkdtemp(path.join(root, "test-results/popup-profile-")), {
  executablePath, headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
const errors = [];
context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const id = new URL(worker.url()).hostname;
  const home = await context.newPage();
  await home.goto(`chrome-extension://${id}/newtab.html`);
  await home.waitForSelector("#shortcuts .shortcut");
  const site = await context.newPage();
  const url = origin + "/article?q=1#part";
  await site.goto(url);
  const cdp = await context.newCDPSession(site);
  const pending = new Map();
  let commandId = 0;
  cdp.on('Target.receivedMessageFromTarget', event => {
    const message = JSON.parse(event.message);
    const callback = pending.get(message.id);
    if (!callback) return;
    pending.delete(message.id);
    if (message.error) callback.reject(new Error(message.error.message));
    else callback.resolve(message.result);
  });
  async function attachPopup() {
    let target;
    const deadline = Date.now() + 5000;
    while (!target && Date.now() < deadline) {
      const { targetInfos } = await cdp.send('Target.getTargets');
      target = targetInfos.find(target => target.url === `chrome-extension://${id}/popup.html`);
      if (!target) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(target, 'Chrome 应已创建真实 action 弹窗');
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
    function send(method, params = {}) {
      const id = ++commandId;
      const result = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
      cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }).catch(error => pending.get(id)?.reject(error));
      return result;
    }
    async function evaluate(fn, arg) {
      const result = await send('Runtime.evaluate', { expression: `(${fn.toString()})(${JSON.stringify(arg) ?? ''})`, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ': ' + result.exceptionDetails.exception?.description);
      return result.result.value;
    }
    async function waitFor(fn, arg, timeout = 15000) {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        if (await evaluate(fn, arg)) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error('弹窗等待超时: ' + JSON.stringify(arg) + '\n' + await evaluate(() => document.body.innerText));
    }
    return {
      evaluate,
      waitForSelector: selector => waitFor(selector => !!document.querySelector(selector), selector),
      inputValue: selector => evaluate(selector => document.querySelector(selector).value, selector),
      isDisabled: selector => evaluate(selector => document.querySelector(selector).disabled, selector),
      fill: (selector, value) => evaluate(({ selector, value }) => { const node = document.querySelector(selector); node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }, { selector, value }),
      check: selector => evaluate(selector => { const node = document.querySelector(selector); if (!node.checked) node.click(); }, selector),
      click: selector => evaluate(selector => document.querySelector(selector).click(), selector),
      getByText: text => ({ waitFor: () => waitFor(({ text, regex }) => regex ? new RegExp(text).test(document.body.innerText) : document.body.innerText.includes(text), { text: text instanceof RegExp ? text.source : text, regex: text instanceof RegExp }) }),
      locator: selector => ({ getAttribute: attribute => evaluate(({ selector, attribute }) => document.querySelector(selector).getAttribute(attribute), { selector, attribute }) }),
      screenshot: async ({ path }) => { const { data } = await send('Page.captureScreenshot'); await writeFile(path, Buffer.from(data, 'base64')); },
      close: () => cdp.send('Target.closeTarget', { targetId: target.targetId }),
    };
  }
  async function openPopup(readable = true) {
    await site.bringToFront();
    for (let attempt = 0; ; attempt++) {
      try { await worker.evaluate(() => chrome.action.openPopup()); break; }
      catch (error) {
        if (attempt >= 9 || !error.message.includes('Failed to open popup')) throw error;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    const popup = await attachPopup();
    if (readable) await popup.waitForSelector('#save-shortcut:not([disabled])');
    return popup;
  }
  let popup = await openPopup();
  assert.equal(await popup.inputValue('#page-title'), "弹窗测试网页");
  assert.equal(await popup.inputValue('#page-url'), url);
  await popup.waitForSelector('#icon-preview img', { timeout: 15000 });
  assert.match(await popup.locator('#icon-preview img').getAttribute('src'), /^data:image\/png;base64,/);
  assert.equal(await popup.evaluate(() => getComputedStyle(document.querySelector('#icon-preview')).backgroundColor), 'rgba(0, 0, 0, 0)', '成功获取的网站图标预览默认透明背景');
  await popup.fill('#page-title', "工具栏新增网页");
  await popup.check('[name="categoryIds"][value="work"]');
  await popup.screenshot({ path: path.join(root, "test-results/popup-add-shortcut.png") });
  await popup.click('#save-shortcut');
  await popup.getByText('快捷方式已添加', { exact: true }).waitFor();
  await home.getByLabel('工具栏新增网页', { exact: true }).waitFor();
  const stored = await worker.evaluate(async () => (await chrome.storage.local.get('document')).document);
  const item = stored.shortcuts.find(item => item.url === url && !item.deleted);
  assert.deepEqual(item.categoryIds, ['home', 'work']);
  assert.equal(item.iconType, 'website');
  assert.equal(item.iconTransparent, true);
  await popup.close();
  popup = await openPopup();
  await popup.check('[name="categoryIds"][value="code"]');
  await popup.click('#save-shortcut');
  await popup.getByText('已补充所选分类，未重复添加', { exact: true }).waitFor();
  await popup.close();
  const responses = await home.evaluate(async url => Promise.all(Array.from({ length: 4 }, () => chrome.runtime.sendMessage({ type: 'save-tab-shortcut', value: { name: '并发', url, categoryIds: ['home'] } }))), url);
  assert.ok(responses.every(response => response.ok));
  const latest = await worker.evaluate(async () => (await chrome.storage.local.get('document')).document);
  assert.equal(latest.shortcuts.filter(item => item.url === url && !item.deleted).length, 1);
  assert.equal(latest.shortcuts.find(entry => entry.id === item.id).name, '工具栏新增网页');
  await home.reload();
  await home.getByLabel('工具栏新增网页', { exact: true }).waitFor();
  await site.goto(origin + '/no-icon');
  popup = await openPopup();
  await popup.getByText(/未获取到图标/).waitFor({ timeout: 15000 });
  await popup.click('#save-shortcut');
  await popup.getByText('快捷方式已添加', { exact: true }).waitFor();
  await popup.close();
  await site.goto(origin + '/slow-save');
  popup = await openPopup();
  // 真实后台完成写入后延迟回执，让自动图标恰好在保存等待期间返回。
  await popup.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async message => {
      const response = await send(message);
      if (message.type === 'save-tab-shortcut') await new Promise(resolve => setTimeout(resolve, 800));
      return response;
    };
  });
  await popup.click('#save-shortcut');
  await popup.getByText('快捷方式已添加', { exact: true }).waitFor();
  const earlySave = await worker.evaluate(async url => (await chrome.storage.local.get('document')).document.shortcuts.find(item => item.url === url && !item.deleted), origin + '/slow-save');
  assert.equal(earlySave.iconType, 'text');
  assert.equal(earlySave.iconTransparent, false);
  assert.equal(await popup.evaluate(() => !!document.querySelector('#icon-preview img')), false, '保存回执等待期间获取的图标不能显示为已保存图标');
  await popup.close();
  await site.goto(origin + '/cdn-icon');
  popup = await openPopup();
  await popup.waitForSelector('#grant-icon-host:not([hidden])');
  await popup.getByText(/图标位于 localhost/).waitFor();
  assert.equal(await popup.isDisabled('#save-shortcut'), false);
  await popup.click('#save-shortcut');
  await popup.getByText('快捷方式已添加').waitFor();
  await popup.close();
  const categoryResponse = await home.evaluate(() => chrome.runtime.sendMessage({ type: 'mutate', operation: { type: 'upsert', collection: 'categories', value: { id: 'popup-temp', name: '临时分类', icon: 'star', order: 20 } } }));
  assert.equal(categoryResponse.ok, true);
  await site.goto(origin + '/retry');
  popup = await openPopup();
  await popup.fill('#page-title', '失败后保留名称');
  await popup.evaluate(() => document.querySelectorAll('[name="categoryIds"]').forEach(input => { input.checked = false; }));
  await popup.click('#save-shortcut');
  await popup.getByText('请至少选择一个分类').waitFor();
  await popup.check('[name="categoryIds"][value="popup-temp"]');
  const deleted = await home.evaluate(() => chrome.runtime.sendMessage({ type: 'mutate', operation: { type: 'delete-category', id: 'popup-temp' } }));
  assert.equal(deleted.ok, true);
  await popup.click('#save-shortcut');
  await popup.getByText(/所选分类已不存在/).waitFor();
  assert.equal(await popup.inputValue('#page-title'), '失败后保留名称');
  assert.equal(await popup.isDisabled('#save-shortcut'), false);
  await popup.evaluate(() => { document.querySelector('[name="categoryIds"][value="popup-temp"]').checked = false; });
  await popup.check('[name="categoryIds"][value="home"]');
  await popup.click('#save-shortcut');
  await popup.getByText('快捷方式已添加').waitFor();
  await popup.close();
  await site.goto('chrome://settings/');
  await site.bringToFront();
  popup = await openPopup(false);
  await popup.getByText(/当前页面/).waitFor();
  assert.equal(await popup.isDisabled('#save-shortcut'), true);
  const newTabEvent = context.waitForEvent('page');
  await popup.click('#open-worktab');
  const newTab = await newTabEvent;
  await newTab.waitForSelector('#shortcuts .shortcut');
  assert.deepEqual(errors, []);
  console.log('通过：真实工具栏弹窗、完整标题网址、自动 SVG 图标转 PNG、多分类保存、跨页面即时更新、并发去重、刷新持久化、图标失败回退、保存图标竞态、未授权 CDN、分类失效与保存重试、内部页面及打开入口');
} finally {
  await context.close();
  await new Promise(resolve => server.close(resolve));
}
