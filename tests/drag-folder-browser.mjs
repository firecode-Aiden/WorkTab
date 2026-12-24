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
const context = await chromium.launchPersistentContext(await mkdtemp(path.join(root, "test-results", "drag-folder-profile-")), {
  executablePath, headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  viewport: { width: 1920, height: 1080 },
});
const errors = [];
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`);
  await page.waitForSelector("#shortcuts .shortcut");
  // 与参考图一致：拖动图标只与目标右下部分重叠，鼠标未进入卡片中央。
  const target = page.locator('#shortcuts .shortcut').filter({ has: page.getByLabel('果核剥壳', { exact: true }) });
  const source = page.locator('#shortcuts [data-shortcut-id="weread"]');
  const box = await target.boundingBox();
  const icon = await target.locator('.site-icon').boundingBox();
  const sourceIcon = await source.locator('.site-icon').boundingBox();
  const x = box.width * 0.76;
  const y = icon.y - box.y + icon.height * 0.96;
  const pointerX = box.x + x;
  const pointerY = box.y + y;
  const overlapWidth = Math.min(icon.x + icon.width, pointerX + sourceIcon.width / 2) - Math.max(icon.x, pointerX - sourceIcon.width / 2);
  const overlapHeight = Math.min(icon.y + icon.height, pointerY + sourceIcon.height / 2) - Math.max(icon.y, pointerY - sourceIcon.height / 2);
  assert.ok(overlapWidth * overlapHeight > icon.width * icon.height * 0.12, '测试拖动图标须与目标图标明显重叠');
  const sourceBox = await source.boundingBox();
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + 28);
  await page.mouse.down();
  await page.mouse.move(pointerX, pointerY, { steps: 12 });
  await page.mouse.move(pointerX, pointerY);
  assert.equal(await target.evaluate((node) => node.classList.contains('folder-drop-target')), true, '重叠目标应高亮显示成组状态');
  assert.equal(await page.locator('.dock-drag-hint').textContent(), '松开创建分组');
  await page.screenshot({ path: path.join(root, 'test-results', 'drag-folder-ready.png') });
  await page.mouse.up();
  const state = await page.evaluate(async () => {
    const response = await chrome.runtime.sendMessage({ type: 'state' });
    return response.data.document;
  });
  assert.equal(state.folders.filter((item) => !item.deleted).length, 1, '右下重叠松开应直接创建分组，而非仅改变顺序');
  const folder = state.folders.find((item) => !item.deleted);
  assert.equal(state.shortcuts.filter((item) => !item.deleted && item.folderId === folder.id).length, 2);
  await page.locator(`#shortcuts [data-layout-item="${folder.id}"]`).waitFor();
  assert.equal(await page.locator('dialog[open]').count(), 0, '拖放直接创建，不需要新建对话框');
  assert.equal(await page.locator('.folder-drop-target').count(), 0, '松开后清理成组高亮');
  const edgeTarget = page.locator('#shortcuts [data-layout-item="deepseek"]');
  const edgeBox = await edgeTarget.boundingBox();
  await page.locator('#shortcuts [data-shortcut-id="chatgpt"]').dragTo(edgeTarget, {
    targetPosition: { x: edgeBox.width - 2, y: 28 },
  });
  const edgeState = await page.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'state' })).data.document);
  assert.equal(edgeState.folders.filter((item) => !item.deleted).length, 1, '外侧拖放仍排序，不额外成组');
  assert.ok(edgeState.shortcuts.find((item) => item.id === 'chatgpt').order > edgeState.shortcuts.find((item) => item.id === 'deepseek').order);
  await page.reload();
  await page.locator(`#shortcuts [data-layout-item="${folder.id}"]`).waitFor();
  assert.deepEqual(errors, []);
  console.log('通过：图标右下重叠直接成组、成组高亮与提示、边缘排序、两个网站保留、无创建对话框及刷新持久化');
} finally { await context.close(); }
