import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdtemp, readdir, mkdir, readFile } from "node:fs/promises";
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
const profile = await mkdtemp(path.join(root, "test-results", "profile-"));
const extension = path.join(root, "extension");
const context = await chromium.launchPersistentContext(profile, {
  executablePath,
  headless: true,
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
  ],
  viewport: { width: 1920, height: 1080 },
});
const errors = [];
context.on("page", (page) =>
  page.on("pageerror", (error) => errors.push(error.message)),
);
try {
  const worker =
    context.serviceWorkers()[0] ||
    (await context.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).hostname;
  const page = await context.newPage();
  await page.goto("chrome://newtab/");
  await page.waitForSelector("#shortcuts .shortcut", { timeout: 10000 });
  assert.equal(await page.title(), "WorkTab · 新标签页");
  console.log("通过：真实新标签页接管");
  await page.click('[data-action="add-shortcut"]');
  await page.fill('#shortcut-form [name="name"]', "验收网站");
  await page.fill('#shortcut-form [name="url"]', "https://example.com/");
  await page.click('#shortcut-form button[type="submit"]');
  await page.getByLabel("验收网站", { exact: true }).waitFor();
  await page.reload();
  await page.getByLabel("验收网站", { exact: true }).waitFor();
  console.log("通过：网站添加与刷新持久化");
  const other = await context.newPage();
  await other.goto(`chrome-extension://${id}/newtab.html`);
  await page.click('[data-action="todos"]');
  await page.fill("#todo-input", "浏览器验收待办");
  await page.click("#todo-form button");
  await other.getByText("1 件待办", { exact: true }).waitFor();
  await page.getByLabel("完成 浏览器验收待办").check();
  await other.getByText("Todo", { exact: true }).waitFor();
  console.log("通过：待办操作与跨标签页更新");
  await page.keyboard.press("Escape");
  await page.click('[data-action="settings"]');
  await page.selectOption('#appearance-form [name="engine"]', "bing");
  await page.click('#appearance-form button[type="submit"]');
  await page.keyboard.press("Escape");
  assert.equal(await other.inputValue("#search-engine"), "bing");
  console.log("通过：设置保存与跨标签页同步");
  await page.click('[data-action="add-category"]');
  await page.fill('#category-form [name="name"]', "验收分类");
  await page.click('#category-form button[type="submit"]');
  await page
    .locator("#section-title")
    .filter({ hasText: "验收分类" })
    .waitFor();
  await page.click('[data-action="add-shortcut"]');
  await page.fill('#shortcut-form [name="name"]', "分类网站");
  await page.fill('#shortcut-form [name="url"]', "https://example.org/");
  await page.check('#shortcut-form [name="pinned"]');
  await page.click('#shortcut-form button[type="submit"]');
  await page.locator("#dock").getByLabel("分类网站", { exact: true }).waitFor();
  await page
    .locator("#shortcuts")
    .getByLabel("分类网站", { exact: true })
    .click({ button: "right" });
  await page.fill('#shortcut-form [name="name"]', "已编辑网站");
  await page.click('#shortcut-form button[type="submit"]');
  await page
    .locator("#shortcuts")
    .getByLabel("已编辑网站", { exact: true })
    .waitFor();
  await page
    .locator("#shortcuts")
    .getByLabel("已编辑网站", { exact: true })
    .click({ button: "right" });
  await page.click("#delete-shortcut");
  await page.click("#confirm-button");
  await page.waitForFunction(
    () => !document.querySelector('#dock a[aria-label="已编辑网站"]'),
  );
  await page
    .locator("#categories")
    .getByRole("button", { name: "主页", exact: true })
    .click();
  console.log("通过：新增分类、分类归属、固定底栏、右键编辑与删除");
  await page.click('[data-action="add-shortcut"]');
  await page.fill('#shortcut-form [name="name"]', "🚀图标测试");
  await page.fill('#shortcut-form [name="url"]', "https://example.com/icons");
  await page.locator('#shortcut-form [name="color"]').fill("#ffffff");
  assert.equal(
    await page.locator("#icon-preview .logo-text").textContent(),
    "🚀图",
  );
  assert.equal(
    await page
      .locator("#icon-preview .logo-text")
      .evaluate((node) => node.style.color),
    "rgb(39, 49, 62)",
  );
  await page
    .locator('#shortcut-form [name="iconType"][value="system"]')
    .check();
  await page
    .getByRole("button", { name: "系统图标：收藏", exact: true })
    .click();
  assert.match(
    await page.locator("#icon-preview use").getAttribute("href"),
    /#star$/,
  );
  await page.click('#shortcut-form button[type="submit"]');
  await page
    .locator("#shortcuts")
    .getByLabel("🚀图标测试", { exact: true })
    .waitFor();
  await page.reload();
  const iconLink = page
    .locator("#shortcuts")
    .getByLabel("🚀图标测试", { exact: true });
  assert.match(await iconLink.locator("use").getAttribute("href"), /#star$/);
  await iconLink.click({ button: "right" });
  await page
    .locator('#shortcut-form [name="iconType"][value="upload"]')
    .check();
  await page.setInputFiles(
    "#shortcut-icon-upload",
    path.join(root, "extension/assets/icon128.png"),
  );
  await page.locator('#icon-crop-dialog[open]').waitFor();
  await page.click('#icon-crop-apply');
  await page.waitForFunction(() =>
    document
      .querySelector("#icon-preview img")
      ?.src.startsWith("data:image/png;base64,"),
  );
  const uploaded = await page.locator("#icon-preview img").getAttribute("src");
  assert.ok(uploaded.length <= 100000);
  await page.setInputFiles("#shortcut-icon-upload", {
    name: "invalid.png",
    mimeType: "image/png",
    buffer: Buffer.from("invalid"),
  });
  await page
    .getByText("请选择 PNG、JPG、WebP、GIF、ICO 或 SVG 图片", { exact: true })
    .waitFor();
  assert.equal(
    await page.locator("#icon-preview img").getAttribute("src"),
    uploaded,
  );
  await page.click('#shortcut-form button[type="submit"]');
  await page.reload();
  assert.equal(
    await page
      .locator("#shortcuts")
      .getByLabel("🚀图标测试", { exact: true })
      .locator("img")
      .getAttribute("src"),
    uploaded,
  );
  await page
    .locator("#shortcuts")
    .getByLabel("🚀图标测试", { exact: true })
    .click({ button: "right" });
  await page.screenshot({
    path: path.join(root, "test-results", "icon-picker.png"),
  });
  await page.locator('#shortcut-form [name="iconType"][value="text"]').check();
  assert.equal(
    await page.locator("#icon-preview .logo-text").textContent(),
    "🚀图",
  );
  await page.click('#shortcut-form button[type="submit"]');
  assert.equal(
    await page
      .locator("#shortcuts")
      .getByLabel("🚀图标测试", { exact: true })
      .locator(".logo-text")
      .textContent(),
    "🚀图",
  );
  console.log(
    "通过：实时文字图标、自动前景色、系统图标选择、图片压缩、失败保留、刷新与模式切换",
  );
  await page.click('[data-action="settings"]');
  await page.click('[data-tab="data"]');
  const downloaded = page.waitForEvent("download");
  await page.click('[data-action="export"]');
  const download = await downloaded;
  const backup = JSON.parse(await readFile(await download.path(), "utf8"));
  assert.equal(backup.version, 1);
  assert.ok(!Object.hasOwn(backup, "webdav"));
  await page.click('[data-action="reset"]');
  await page.click("#confirm-button");
  await page.getByText("已恢复默认设置", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page
    .getByLabel("验收网站", { exact: true })
    .waitFor({ state: "hidden" });
  console.log("通过：设置导出与恢复默认");
  await page.evaluate(async () => {
    await document.fonts.ready;
    await fetch("assets/icons.svg");
  });
  await page.waitForFunction(
    () => !document.querySelector("#toast").classList.contains("visible"),
  );
  await page.locator("body").click({ position: { x: 180, y: 30 } });
  await page.screenshot({
    path: path.join(root, "test-results", "desktop.png"),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: path.join(root, "test-results", "mobile.png"),
    fullPage: true,
  });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  assert.deepEqual(errors, []);
  console.log("通过：窄屏无横向溢出，页面无脚本错误");
} finally {
  await context.close();
}
