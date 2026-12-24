import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
await mkdir(path.join(root, 'test-results'), { recursive: true });
const cache = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const versions = (await readdir(cache)).filter(name => /^chromium-\d+$/.test(name)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
const extension = path.join(root, 'extension');
const context = await chromium.launchPersistentContext(await mkdtemp(path.join(root, 'test-results', 'feedback-profile-')), {
  executablePath: process.env.CHROMIUM_PATH || path.join(cache, versions[0], 'chrome-win64', 'chrome.exe'),
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
const errors = [];
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`);
  await page.waitForSelector('#shortcuts .shortcut');
  for (const [width, height] of [[1440, 1000], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await page.click('[data-action="sync-settings"]');
    const message = '服务器返回了 XML，无法读取同步文件。本地数据已保留，请检查 WebDAV 地址。';
    await page.evaluate(async message => { const { toast } = await import('./ui.js'); toast(message); }, message);
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('#toast')).opacity) > 0.99);
    const front = await page.locator('#toast').evaluate(node => {
      const box = node.getBoundingClientRect();
      node.style.pointerEvents = 'auto';
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      node.style.pointerEvents = '';
      return hit === node || node.contains(hit);
    });
    await page.screenshot({ path: path.join(root, 'test-results', `sync-feedback-${width}.png`) });
    assert.equal(front, true, '设置弹窗打开时提示必须完整显示在遮罩上方');
    const box = await page.locator('#toast').boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height);
    assert.equal(await page.locator('#toast').evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await page.keyboard.press('Escape');
    await page.locator('#settings-dialog').waitFor({ state: 'hidden' });
    await page.click('[data-action="add-shortcut"]');
    await page.evaluate(async () => { const { toast } = await import('./ui.js'); toast('再次提示，显示在新打开的弹窗上方'); });
    assert.equal(await page.locator('#toast').evaluate(node => {
      const box = node.getBoundingClientRect();
      node.style.pointerEvents = 'auto';
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      node.style.pointerEvents = '';
      return hit === node;
    }), true, '新的弹窗打开后，重复提示也应重新显示在顶层');
    await page.keyboard.press('Escape');
    await page.locator('#shortcut-dialog').waitFor({ state: 'hidden' });
  }
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#toast')).display === 'none', null, { timeout: 8000 });
  assert.deepEqual(errors, []);
  console.log('通过：设置与新打开弹窗中的顶层提示、桌面及窄屏无截断、提示自动消失、无页面错误');
} finally { await context.close(); }
