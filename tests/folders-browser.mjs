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
const context = await chromium.launchPersistentContext(await mkdtemp(path.join(root, "test-results", "folders-profile-")), {
  executablePath, headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  viewport: { width: 1600, height: 1000 },
});
const errors = [];
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`);
  await page.waitForSelector("#shortcuts .shortcut");
  assert.equal(await page.locator('[data-action="add-folder"]').count(), 1, "应提供新建分组入口");
  await page.click('[data-action="add-folder"]');
  await page.fill('#folder-form [name="name"]', "AI 对话");
  await page.check('#folder-members input[value="doubao"]');
  await page.check('#folder-members input[value="chatgpt"]');
  await page.click('#folder-form [type="submit"]');
  await page.locator('#folder-edit-dialog').waitFor({ state: "hidden" });
  const folder = page.locator('#shortcuts .folder-tile').filter({ hasText: "AI 对话" });
  await folder.waitFor();
  const folderId = await folder.getAttribute("data-layout-item");
  assert.equal(await folder.locator('.folder-preview a').count(), 2, '分组预览图标应提供直接打开网站的链接');
  await context.route('https://chatgpt.com/**', (route) => route.fulfill({
    contentType: 'text/html', body: '<title>测试网站</title><p>测试网站</p>',
  }));
  const previewLink = folder.locator('[data-shortcut-id="chatgpt"]');
  assert.equal(await previewLink.getAttribute('href'), 'https://chatgpt.com/');
  const popupPromise = context.waitForEvent('page');
  await previewLink.locator('.site-icon').click();
  const popup = await popupPromise;
  await popup.waitForURL('https://chatgpt.com/');
  assert.equal(await page.locator('#folder-view-dialog').evaluate((node) => node.open), false, '点击预览图标不能展开分组');
  await popup.close();
  await page.evaluate(async () => {
    await chrome.runtime.sendMessage({ type: 'mutate', operation: { type: 'settings', value: { openInNewTab: false } } });
  });
  await page.reload();
  await folder.waitFor();
  assert.equal(await previewLink.getAttribute('target'), null, '预览链接应遵循当前页打开设置');
  await previewLink.click();
  await page.waitForURL('https://chatgpt.com/');
  await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`);
  await folder.waitFor();
  assert.equal(await page.locator('#folder-view-dialog').evaluate((node) => node.open), false);
  await page.evaluate(async () => {
    await chrome.runtime.sendMessage({ type: 'mutate', operation: { type: 'settings', value: { openInNewTab: true } } });
  });
  await page.reload();
  await folder.waitFor();
  for (const selector of ['.folder-preview', '.folder-name', '.folder-count']) {
    const region = await folder.locator(selector).boundingBox();
    // 用真实坐标点击，确认装饰层下面的展开按钮能接收事件。
    await page.mouse.click(region.x + (selector === '.folder-preview' ? 8 : region.width / 2),
      region.y + (selector === '.folder-preview' ? 8 : region.height / 2));
    assert.equal(await page.locator('#folder-view-dialog').evaluate((node) => node.open), true, '图标之外的区域应展开分组');
    await page.keyboard.press('Escape');
  }
  await folder.locator('[data-action="open-folder"]').focus();
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#folder-view-dialog').evaluate((node) => node.open), true, '展开按钮支持键盘');
  await page.keyboard.press('Escape');
  await previewLink.focus();
  const keyboardPopupPromise = context.waitForEvent('page');
  await page.keyboard.press('Enter');
  const keyboardPopup = await keyboardPopupPromise;
  await keyboardPopup.waitForURL('https://chatgpt.com/');
  assert.equal(await page.locator('#folder-view-dialog').evaluate((node) => node.open), false, '链接键盘激活不能展开分组');
  await keyboardPopup.close();
  await page.locator('#section-title').click();
  const hoverBox = await folder.boundingBox();
  await page.mouse.move(hoverBox.x + 8, hoverBox.y + 8);
  await folder.screenshot({ path: path.join(root, 'test-results', 'folder-preview-links.png') });
  assert.equal(await page.locator('#shortcuts [data-layout-item="doubao"]').count(), 0);
  await page.locator('#dock [data-shortcut-id="doubao"]').waitFor();
  await folder.locator('[data-action="open-folder"]').click();
  assert.equal(await page.locator('#folder-content .shortcut').count(), 2);
  assert.equal(await page.locator('#folder-content [data-shortcut-id="chatgpt"]').getAttribute("href"), "https://chatgpt.com/");
  await page.screenshot({ path: path.join(root, "test-results", "folder-open.png") });
  await page.click('#folder-view-dialog [data-action="edit-folder"]');
  await page.fill('#folder-form [name="name"]', "常用 AI");
  await page.selectOption('#folder-form [name="categoryId"]', "tools");
  await page.click('#folder-form [type="submit"]');
  await page.locator('#folder-edit-dialog').waitFor({ state: "hidden" });
  await page.click('#folder-view-dialog .close-button');
  await page.locator('#categories [data-id="tools"]').click();
  const renamed = page.locator(`#shortcuts [data-layout-item="${folderId}"]`);
  await renamed.waitFor();
  assert.match(await renamed.textContent(), /常用 AI/);
  await renamed.locator('[data-action="open-folder"]').click();
  await page.locator('#folder-content [data-layout-item="doubao"] [data-action="leave-folder"]').click();
  await page.locator('#folder-content [data-layout-item="doubao"]').waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await page.locator('#shortcuts [data-layout-item="doubao"]').waitFor();
  await page.reload();
  await page.locator('#categories [data-id="tools"]').click();
  await page.locator(`#shortcuts [data-layout-item="${folderId}"]`).waitFor();
  await page.screenshot({ path: path.join(root, "test-results", "folders-grid.png") });
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator(`#shortcuts [data-layout-item="${folderId}"] [data-action="open-folder"]`).click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator('#folder-view-dialog').evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    if (width === 390) await page.screenshot({ path: path.join(root, "test-results", "folder-mobile.png") });
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.locator(`#shortcuts [data-layout-item="${folderId}"]`).hover();
  await page.locator(`#shortcuts [data-layout-item="${folderId}"] .folder-edit`).click();
  await page.click('#dissolve-folder');
  await page.click('#confirm-button');
  await page.locator(`#shortcuts [data-layout-item="${folderId}"]`).waitFor({ state: "hidden" });
  await page.locator('#categories [data-id="tools"]').click();
  await page.locator('#shortcuts [data-layout-item="chatgpt"]').waitFor();
  const doubao = page.locator('#shortcuts [data-layout-item="doubao"]');
  const chatgpt = page.locator('#shortcuts [data-layout-item="chatgpt"]');
  const box = await doubao.boundingBox();
  await chatgpt.locator('a').dragTo(doubao, { targetPosition: { x: box.width / 2, y: 28 } });
  await page.locator('#shortcuts .folder-tile').waitFor();
  const draggedId = await page.locator('#shortcuts .folder-tile').getAttribute('data-layout-item');
  await page.locator('#categories [data-id="home"]').click();
  await page.locator('#shortcuts [data-shortcut-id="deepseek"]').dragTo(page.locator('#categories [data-id="tools"]'));
  await page.locator('#categories [data-id="tools"]').click();
  const dragged = page.locator(`#shortcuts [data-layout-item="${draggedId}"]`);
  const draggedBox = await dragged.boundingBox();
  await page.locator('#shortcuts [data-shortcut-id="deepseek"]').dragTo(dragged, {
    targetPosition: { x: draggedBox.width / 2, y: 40 },
  });
  await dragged.filter({ hasText: "3 个网站" }).waitFor();
  await dragged.locator('[data-action="open-folder"]').click();
  const memberA = page.locator('#folder-content [data-layout-item="doubao"]');
  const memberB = page.locator('#folder-content [data-layout-item="chatgpt"]');
  const memberBox = await memberB.boundingBox();
  await memberA.locator('a').dragTo(memberB, { targetPosition: { x: memberBox.width - 2, y: 28 } });
  await page.waitForFunction(() => {
    const ids = [...document.querySelectorAll('#folder-content>[data-layout-item]')].map((node) => node.dataset.layoutItem);
    return ids.indexOf('doubao') > ids.indexOf('chatgpt');
  });
  await page.locator('#folder-content [data-shortcut-id="deepseek"]').dragTo(page.locator('#folder-pin-zone'));
  await page.locator('#dock [data-shortcut-id="deepseek"]').waitFor({ state: "attached" });
  await page.locator('#folder-content [data-shortcut-id="deepseek"]').dragTo(page.locator('#folder-exit-zone'));
  await page.locator('#folder-content [data-layout-item="deepseek"]').waitFor({ state: "hidden" });
  await page.keyboard.press('Escape');
  await page.locator('#shortcuts [data-layout-item="deepseek"]').waitFor();
  await dragged.locator('.folder-preview a').first().dragTo(page.locator('#dock'));
  await page.locator(`#dock [data-id="${draggedId}"]`).waitFor();
  assert.equal(await page.locator('#folder-view-dialog').evaluate((node) => node.open), false, '拖动预览图标应移动分组而非触发链接');
  await page.locator(`#dock [data-id="${draggedId}"]`).click();
  await page.locator('#folder-view-dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator(`#dock [data-id="${draggedId}"]`).dragTo(page.locator('#section-title'));
  await page.locator(`#dock [data-id="${draggedId}"]`).waitFor({ state: "hidden" });
  await dragged.waitFor();
  await dragged.locator('[data-action="open-folder"]').dragTo(page.locator('#categories [data-id="ai"]'));
  await page.locator('#categories [data-id="ai"]').click();
  await dragged.waitFor();
  await dragged.locator('[data-action="open-folder"]').click();
  await page.locator('#folder-content [data-layout-item="chatgpt"]').hover();
  await page.locator('#folder-content [data-layout-item="chatgpt"] .shortcut-edit').click();
  await page.selectOption('#shortcut-form [name="folderId"]', "");
  await page.click('#shortcut-form [type="submit"]');
  await page.locator('#shortcut-dialog').waitFor({ state: "hidden" });
  const released = await page.evaluate(async () => {
    const state = await chrome.runtime.sendMessage({ type: "state" });
    return state.data.document.shortcuts.find((item) => item.id === "chatgpt");
  });
  assert.ok(released.categoryIds.includes("ai"), "移动分组后从编辑窗口移出成员应保留分组当前分类归属");
  await page.click('#folder-view-dialog .close-button');
  await page.locator('#shortcuts [data-layout-item="chatgpt"]').waitFor();
  await page.locator('#categories [data-id="tools"]').click();
  await dragged.waitFor({ state: "hidden" });
  await page.locator('#categories [data-id="ai"]').click();
  const lastSite = page.locator('#shortcuts .shortcut').last();
  const lastBox = await lastSite.boundingBox();
  const lastId = await lastSite.getAttribute('data-layout-item');
  await dragged.locator('[data-action="open-folder"]').dragTo(lastSite, { targetPosition: { x: lastBox.width - 2, y: 28 } });
  await page.waitForFunction(({ draggedId, lastId }) => {
    const ids = [...document.querySelectorAll('#shortcuts>[data-layout-item]')].map((node) => node.dataset.layoutItem);
    return ids.indexOf(draggedId) > ids.indexOf(lastId);
  }, { draggedId, lastId });
  await dragged.hover();
  await dragged.locator('.folder-edit').click();
  await page.fill('#folder-form [name="name"]', 'AI 对话与常用网站');
  for (const id of ['chatgpt', 'deepseek', 'kimi', 'gmail'])
    await page.check(`#folder-members input[value="${id}"]`);
  await page.click('#folder-form [type="submit"]');
  await page.locator('#folder-edit-dialog').waitFor({ state: 'hidden' });
  assert.equal(await dragged.locator('.folder-preview .site-icon').count(), 4, '折叠预览最多四个图标');
  const bounds = await dragged.locator('.folder-preview').evaluate((node) => {
    const preview = node.getBoundingClientRect();
    return [...node.querySelectorAll('a')].every((link) => {
      const box = link.getBoundingClientRect();
      const style = getComputedStyle(link);
      return box.left >= preview.left && box.right <= preview.right && box.top >= preview.top && box.bottom <= preview.bottom
        && style.borderTopStyle === 'solid' && parseFloat(style.borderTopWidth) > 0;
    });
  });
  assert.equal(bounds, true, '四个链接应完整位于卡片内且边界清晰');
  await page.locator('#section-title').click();
  await dragged.screenshot({ path: path.join(root, 'test-results', 'folder-preview-four.png') });
  await page.screenshot({ path: path.join(root, 'test-results', 'folders-grid.png') });
  await dragged.locator('[data-action="open-folder"]').click();
  assert.equal(await page.locator('#folder-content .shortcut').count(), 5);
  await page.screenshot({ path: path.join(root, 'test-results', 'folder-open.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.locator('#folder-view-dialog').evaluate((node) => node.scrollWidth <= node.clientWidth), true);
  await page.screenshot({ path: path.join(root, 'test-results', 'folder-mobile.png') });
  await page.keyboard.press('Escape');
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await dragged.locator('.folder-preview').evaluate((node) => {
      const preview = node.getBoundingClientRect();
      return [...node.querySelectorAll('a')].every((link) => {
        const box = link.getBoundingClientRect();
        return box.left >= preview.left && box.right <= preview.right && box.top >= preview.top && box.bottom <= preview.bottom;
      });
    }), true, `${width}px 窄屏下图标不能溢出分组卡片`);
    if (width === 390) await dragged.screenshot({ path: path.join(root, 'test-results', 'folder-preview-mobile.png') });
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.click('[data-action="add-folder"]');
  await page.fill('#folder-form [name="name"]', '空分组');
  await page.click('#folder-form [type="submit"]');
  await page.locator('#folder-edit-dialog').waitFor({ state: 'hidden' });
  const empty = page.locator('#shortcuts .folder-tile').filter({ hasText: '空分组' });
  assert.equal(await empty.locator('.folder-preview a').count(), 0);
  const emptyPreview = await empty.locator('.folder-preview').boundingBox();
  await page.mouse.click(emptyPreview.x + emptyPreview.width / 2, emptyPreview.y + emptyPreview.height / 2);
  assert.equal(await page.locator('#folder-view-dialog').evaluate((node) => node.open), true, '空分组仍可以展开');
  assert.equal(await page.locator('#folder-content .folder-empty').count(), 1);
  assert.deepEqual(errors, []);
  console.log('通过：预览图标直接打开网站、新标签页及当前页设置、空白/名称/数量展开、键盘访问、图标边界和预览图标拖动整个分组');
  console.log("通过：分组创建、预览、展开、改名、分类、移出、刷新、解散、Dock 保留及窄屏");
  console.log("通过：拖动合组、拖入已有分组、成员排序、移出、固定成员与分组到 Dock、分组排序及分类移动");
} finally { await context.close(); }
