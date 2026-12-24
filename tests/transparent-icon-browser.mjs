import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
await mkdir(path.join(root, "test-results"), { recursive: true });
const cache = path.join(process.env.LOCALAPPDATA, "ms-playwright");
const versions = (await readdir(cache)).filter((name) => /^chromium-\d+$/.test(name))
  .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
const executablePath = process.env.CHROMIUM_PATH || path.join(cache, versions[0], "chrome-win64", "chrome.exe");
const extension = path.join(root, "extension");
const context = await chromium.launchPersistentContext(await mkdtemp(path.join(root, "test-results", "transparent-profile-")), {
  executablePath, headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  viewport: { width: 1440, height: 1000 },
});
const errors = [];
async function transparent(locator) {
  assert.equal(await locator.evaluate((node) => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
  assert.equal(await locator.evaluate((node) => getComputedStyle(node).boxShadow), 'none');
}
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`);
  await page.waitForSelector('#shortcuts .shortcut');
  await page.locator('#shortcuts [data-shortcut-id="docs"]').click({ button: 'right' });
  assert.equal(await page.locator('#shortcut-form [name="iconTransparent"]').count(), 1, '编辑窗口应有透明背景选项');
  const color = await page.locator('#shortcut-form [name="color"]').inputValue();
  await page.check('#shortcut-form [name="iconTransparent"]');
  await transparent(page.locator('#icon-preview .site-icon'));
  assert.equal(await page.locator('#shortcut-form [name="color"]').isDisabled(), true);
  await page.uncheck('#shortcut-form [name="iconTransparent"]');
  assert.equal(await page.locator('#shortcut-form [name="color"]').inputValue(), color);
  assert.notEqual(await page.locator('#icon-preview .site-icon').evaluate((node) => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
  await page.check('#shortcut-form [name="iconTransparent"]');
  await page.check('#shortcut-form [name="pinned"]');
  await page.click('#shortcut-form [type="submit"]');
  await page.locator('#shortcut-dialog').waitFor({ state: 'hidden' });
  await page.locator('#section-title').click();
  await transparent(page.locator('#shortcuts [data-shortcut-id="docs"] .site-icon'));
  await transparent(page.locator('#dock [data-shortcut-id="docs"] .site-icon'));
  await page.reload();
  await page.waitForSelector('#shortcuts .shortcut');
  await transparent(page.locator('#shortcuts [data-shortcut-id="docs"] .site-icon'));
  await page.locator('#shortcuts [data-shortcut-id="docs"]').click({ button: 'right' });
  assert.equal(await page.isChecked('#shortcut-form [name="iconTransparent"]'), true);
  await page.check('#shortcut-form [name="iconType"][value="text"]');
  await transparent(page.locator('#icon-preview .site-icon'));
  assert.equal(await page.locator('#icon-preview .logo-text').evaluate((node) => getComputedStyle(node).color), 'rgb(39, 49, 62)');
  await page.check('#shortcut-form [name="iconType"][value="upload"]');
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 32; canvas.height = 32;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#04a3e5'; ctx.fillRect(8, 8, 16, 16);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.setInputFiles('#shortcut-icon-upload', { name: 'transparent.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.locator('#icon-crop-dialog[open]').waitFor();
  await page.click('#icon-crop-apply');
  await page.waitForSelector('#icon-preview img');
  const image = await page.locator('#icon-preview img').getAttribute('src');
  assert.equal(await page.locator('#icon-preview img').evaluate(async (node) => {
    await node.decode();
    const canvas = document.createElement('canvas'); canvas.width = 128; canvas.height = 128;
    const ctx = canvas.getContext('2d'); ctx.drawImage(node, 0, 0);
    return ctx.getImageData(0, 0, 1, 1).data[3];
  }), 0, '上传 PNG 的透明像素不能被填色');
  await transparent(page.locator('#icon-preview .site-icon'));
  await page.screenshot({ path: path.join(root, 'test-results', 'transparent-icon-picker.png') });
  await page.click('#shortcut-form [type="submit"]');
  await page.locator('#shortcut-dialog').waitFor({ state: 'hidden' });
  await page.click('[data-action="add-folder"]');
  await page.fill('#folder-form [name="name"]', '透明图标');
  await page.check('#folder-members input[value="docs"]');
  await page.click('#folder-form [type="submit"]');
  await page.locator('#folder-edit-dialog').waitFor({ state: 'hidden' });
  await page.locator('#section-title').click();
  await transparent(page.locator('#shortcuts .folder-preview .site-icon'));
  await page.locator('#shortcuts [data-action="open-folder"]').click();
  await transparent(page.locator('#folder-content [data-shortcut-id="docs"] .site-icon'));
  assert.equal(await page.locator('#folder-content img').getAttribute('src'), image);
  await page.locator('#folder-content [data-layout-item="docs"]').hover();
  await page.locator('#folder-content .shortcut-edit').click();
  await page.uncheck('#shortcut-form [name="iconTransparent"]');
  await page.click('#shortcut-form [type="submit"]');
  await page.locator('#shortcut-dialog').waitFor({ state: 'hidden' });
  assert.notEqual(await page.locator('#folder-content .site-icon').evaluate((node) => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
  assert.deepEqual(errors, []);
  console.log('通过：透明开关、颜色恢复、系统/文字/上传图标、PNG alpha、保存刷新、Dock 及分组预览和展开');
} finally { await context.close(); }
