import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, cp, readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { createDefaultDocument } from '../extension/model.js';

const root = path.resolve(import.meta.dirname, '..');
await mkdir(path.join(root, 'test-results'), { recursive: true });
const cache = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const versions = (await readdir(cache)).filter(name => /^chromium-\d+$/.test(name)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
let cors = false;
let puts = 0;
const hits = [];
const document = createDefaultDocument();
const download = http.createServer((req, res) => {
  hits.push({ method: req.method, authorization: req.headers.authorization, cookie: req.headers.cookie });
  const headers = { 'Content-Type': 'application/json' };
  if (cors) headers['Access-Control-Allow-Origin'] = '*';
  res.writeHead(200, headers).end(JSON.stringify(document));
});
await new Promise(resolve => download.listen(0, resolve));
const target = `http://localhost:${download.address().port}/signed.json`;
const dav = http.createServer((req, res) => {
  assert.equal(req.headers.authorization, 'Basic ' + Buffer.from('test:secret').toString('base64'));
  if (req.url === "/dav/worktab-favorites.json") { res.writeHead(404).end(); return; }
  if (req.method === 'PROPFIND') { res.writeHead(207).end('<multistatus/>'); return; }
  if (req.method === 'PUT') { puts++; res.writeHead(201).end(); return; }
  res.writeHead(302, { Location: target }).end();
});
await new Promise(resolve => dav.listen(0, '127.0.0.1', resolve));
const config = { url: `http://127.0.0.1:${dav.address().port}/dav/`, username: 'test', password: 'secret', enabled: false };

async function verify(granted, allowCors) {
  cors = allowCors;
  hits.length = 0;
  const folder = await mkdtemp(path.join(root, 'test-results', 'redirect-extension-'));
  await cp(path.join(root, 'extension'), folder, { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(folder, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['http://127.0.0.1/*', ...(granted ? ['http://localhost/*'] : [])];
  await writeFile(path.join(folder, 'manifest.json'), JSON.stringify(manifest));
  const context = await chromium.launchPersistentContext(await mkdtemp(path.join(root, 'test-results', 'redirect-profile-')), {
    headless: true,
    viewport: { width: 1440, height: 1000 },
    executablePath: process.env.CHROMIUM_PATH || path.join(cache, versions[0], 'chrome-win64', 'chrome.exe'),
    args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`],
  });
  const errors = [];
  try {
    await context.addCookies([{ name: 'kodUserID', value: 'web-login', url: target }]);
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    await worker.evaluate(({ config, document }) => chrome.storage.local.set({ webdav: config, document }), { config, document });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`);
    await page.waitForSelector('#shortcuts .shortcut');
    await page.click('[data-action="settings"]');
    await page.click('[data-tab="sync"]');
    await page.click('#sync-now');
    await page.waitForFunction(() => ['同步失败', '手动同步'].includes(document.querySelector('#sync-status-title').textContent) && document.querySelector('#sync-now').disabled === false);
    const status = await worker.evaluate(async () => (await chrome.storage.local.get('syncStatus')).syncStatus);
    if (!granted && !allowCors) {
      assert.equal(status.phase, 'error');
      assert.equal(status.needsPermission, 'http://localhost/*');
      await page.locator('#grant-download-host').waitFor();
      assert.equal(await page.locator('#grant-download-host').getAttribute('title'), 'http://localhost/*');
      await page.screenshot({ path: path.join(root, 'test-results', 'webdav-download-permission.png') });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('#grant-download-host').scrollIntoViewIfNeeded();
      assert.equal(await page.locator('#grant-download-host').evaluate(node => node.scrollWidth <= node.clientWidth), true);
      await page.screenshot({ path: path.join(root, 'test-results', 'webdav-download-permission-390.png') });
      // 无界面环境不能点击 Chrome 权限弹窗，验证拒绝权限时不误报同步成功。
      await page.evaluate(() => {
        window.requestedOrigins = null;
        chrome.permissions.request = async args => { window.requestedOrigins = args.origins; return false; };
      });
      await page.click('#grant-download-host');
      await page.getByText('未获得下载服务器访问权限，本地数据已保留，可稍后重新授权', { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.requestedOrigins), ['http://localhost/*']);
      assert.equal(puts, 0);
    } else {
      assert.equal(status.phase, 'success');
      assert.equal(status.protectedWrite, false);
      assert.equal(await page.locator('#grant-download-host').isHidden(), true);
    }
    assert.ok(hits.length > 0);
    assert.ok(hits.every(item => item.method === 'GET' && !item.authorization && !item.cookie));
    assert.equal(await worker.evaluate(() => chrome.webRequest.onBeforeRedirect.hasListeners()), false, '请求结束应移除临时跳转监听');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
try {
  await verify(false, false);
  console.log('通过：真实不同主机且无 CORS 时提示准确下载主机、显示授权重试、拒绝授权保留本地和云端');
  await verify(true, false);
  console.log('通过：下载主机获得权限后即使无 CORS 也能同步，下载端无账号密码和 Cookie');
  await verify(false, true);
  console.log('通过：目标允许 CORS 时无需额外授权，临时跳转监听全部移除');
} finally {
  dav.closeAllConnections(); download.closeAllConnections();
  await Promise.all([new Promise(resolve => dav.close(resolve)), new Promise(resolve => download.close(resolve))]);
}
