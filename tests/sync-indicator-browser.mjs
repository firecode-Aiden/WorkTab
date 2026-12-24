import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, cp, readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { validateDocument } from '../extension/model.js';

const root = path.resolve(import.meta.dirname, '..');
await mkdir(path.join(root, 'test-results'), { recursive: true });
const cache = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const versions = (await readdir(cache)).filter(name => /^chromium-\d+$/.test(name)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const folder = await mkdtemp(path.join(root, 'test-results', 'indicator-extension-'));
await cp(path.join(root, 'extension'), folder, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(folder, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['http://127.0.0.1/*'];
await writeFile(path.join(folder, 'manifest.json'), JSON.stringify(manifest));

let mode = 'missing';
let remote;
let gets = 0;
let puts = 0;
let releaseDownload;
const server = http.createServer(async (req, res) => {
  assert.equal(req.headers.authorization, 'Basic ' + Buffer.from('test:secret').toString('base64'));
  if (req.url === "/dav/worktab-favorites.json") { res.writeHead(404).end(); return; }
  if (req.method === 'GET') {
    gets++;
    if (mode === 'missing') releaseDownload = () => res.writeHead(404).end();
    else if (mode === 'error') res.writeHead(500).end();
    else res.writeHead(200, { 'Content-Type': 'application/json', ETag: '"1"' }).end(JSON.stringify(remote));
  } else if (req.method === 'PUT') {
    puts++;
    let body = '';
    for await (const chunk of req) body += chunk;
    remote = JSON.parse(body);
    res.writeHead(201).end();
  } else res.writeHead(405).end();
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const config = { url: `http://127.0.0.1:${server.address().port}/dav/`, username: 'test', password: 'secret', enabled: false };
let context;
try {
  context = await chromium.launchPersistentContext(await mkdtemp(path.join(root, 'test-results', 'indicator-profile-')), {
    headless: true,
    viewport: { width: 1440, height: 1000 },
    executablePath: process.env.CHROMIUM_PATH || path.join(cache, versions[0], 'chrome-win64', 'chrome.exe'),
    args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`);
  await page.waitForSelector('#shortcuts .shortcut');
  const indicator = page.locator('#sync-indicator');
  await indicator.click();
  assert.equal(await page.locator('#webdav-form').isVisible(), true, '未配置时打开 WebDAV 设置');
  assert.equal(gets, 0);
  await page.keyboard.press('Escape');

  await worker.evaluate(config => chrome.storage.local.set({ webdav: config }), config);
  await page.waitForFunction(() => document.querySelector('#sync-indicator').textContent.includes('手动同步'));
  const localBefore = validateDocument(await page.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'state' })).data.document));
  const firstGet = new Promise(resolve => server.once('request', resolve));
  await indicator.click();
  assert.equal(await page.locator('#settings-dialog').evaluate(node => node.open), false, '已配置时直接同步，不弹出设置');
  await page.waitForFunction(() => document.querySelector('#sync-indicator').dataset.phase === 'syncing');
  assert.equal(await indicator.isDisabled(), true, '同步中禁用按钮');
  assert.equal(await indicator.textContent(), '正在同步');
  await indicator.evaluate(node => node.click());
  await page.waitForFunction(() => document.querySelector('#sync-now').disabled);
  await firstGet;
  assert.equal(gets, 1, '重复点击不新增请求');
  assert.equal(typeof releaseDownload, 'function');
  releaseDownload();
  await page.waitForFunction(() => document.querySelector('#sync-indicator').dataset.phase === 'success');
  assert.equal(await indicator.isDisabled(), false);
  assert.equal(puts, 1, '首次手动同步上传本地工作台');
  assert.deepEqual(remote, localBefore);
  assert.equal(await page.locator('#settings-dialog').evaluate(node => node.open), false);
  await page.getByText('工作台已同步', { exact: true }).waitFor();
  console.log('通过：未配置打开设置，已配置且自动同步关闭时直接读写，同步中禁用且不重复请求');

  mode = 'error';
  await indicator.click();
  await page.waitForFunction(() => document.querySelector('#sync-indicator').dataset.phase === 'error');
  await page.getByText('读取同步文件（GET）失败：WebDAV 服务器请求失败（HTTP 500）', { exact: true }).last().waitFor();
  assert.equal(await indicator.isDisabled(), false);
  assert.equal(await page.locator('#settings-dialog').evaluate(node => node.open), false);
  assert.equal(puts, 1, '读取失败不写入云端');
  assert.deepEqual(await worker.evaluate(async () => (await chrome.storage.local.get('document')).document), localBefore);
  mode = 'success';
  await indicator.click();
  await page.waitForFunction(() => document.querySelector('#sync-indicator').dataset.phase === 'success');
  assert.equal(gets, 3);
  assert.equal(puts, 1, '相同数据不重复上传');
  console.log('通过：失败提示可见，失败后可直接重试，本地及云端数据保持');

  await worker.evaluate(config => chrome.storage.local.set({ webdav: { ...config, enabled: true } }), config);
  await page.waitForFunction(() => document.querySelector('#sync-indicator').textContent.includes('自动同步已开启'));
  await indicator.click();
  await page.waitForFunction(() => document.querySelector('#sync-indicator').dataset.phase === 'success' && !document.querySelector('#sync-indicator').disabled);
  assert.equal(gets, 4, '启用自动同步时同样可直接手动同步');
  assert.equal(await page.locator('#settings-dialog').evaluate(node => node.open), false);
  await page.click('[data-action="settings"]');
  await page.click('[data-tab="sync"]');
  assert.equal(await page.locator('#webdav-form').isVisible(), true, '独立设置入口仍可管理 WebDAV');
  assert.deepEqual(errors, []);
  console.log('通过：自动同步开启时手动同步可用，设置入口保留，无页面错误');
} finally {
  await context?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
