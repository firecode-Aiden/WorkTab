import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir } from "node:fs/promises";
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
const extension = path.join(root, "extension");
const context = await chromium.launchPersistentContext(
  await mkdtemp(path.join(root, "test-results", "workspace-profile-")),
  {
    executablePath,
    headless: true,
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
    viewport: { width: 1920, height: 1080 },
  },
);
const errors = [];
try {
  const worker =
    context.serviceWorkers()[0] ||
    (await context.waitForEvent("serviceworker"));
  const url = `chrome-extension://${new URL(worker.url()).hostname}/newtab.html`;
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await page.waitForSelector("#shortcuts .shortcut");
  assert.equal(await page.locator(".dashboard").count(), 0);
  assert.equal(await page.locator("#shortcuts > .widget").count(), 4);
  assert.equal(
    await page.locator('#shortcuts a[aria-label="Gmail"]').count(),
    1,
  );
  const calendar = page.locator(
    '#shortcuts [data-layout-item="widget-calendar"]',
  );
  await calendar.locator(".widget-edit").click();
  await page.click("#remove-widget");
  await calendar.waitFor({ state: "hidden" });
  await page.click('[data-action="add-widgets"]');
  await page.click('[data-add-widget="calendar"]');
  await calendar.waitFor();
  await page.locator('#categories [data-id="work"]').click();
  assert.equal(await calendar.count(), 0, "主页添加的日历不得出现在工作分组");
  assert.equal(await page.locator("#shortcuts > .widget").count(), 0, "默认组件不得归属工作分组");
  await page.locator('#categories [data-id="home"]').click();
  await calendar.waitFor();
  await page.reload();
  await calendar.waitFor();
  await calendar.locator(".widget-edit").click();
  assert.equal(await page.locator('#widget-form [name="categoryId"]').inputValue(), "home");
  await page.selectOption('#widget-form [name="categoryId"]', "work");
  await page.click('#widget-form [type="submit"]');
  await page.locator('#categories [data-id="work"]').click();
  await calendar.waitFor();
  await calendar.locator(".widget-drag").dragTo(page.locator('#categories [data-id="home"]'));
  await calendar.waitFor({ state: "hidden" });
  await page.locator('#categories [data-id="home"]').click();
  await calendar.waitFor();
  await calendar.locator(".widget-edit").click();
  await page.selectOption('#widget-form [name="categoryId"]', "work");
  await page.click('#widget-form [type="submit"]');
  await page.locator('#categories [data-id="work"]').click();
  await calendar.locator(".widget-edit").click();
  await page.selectOption('#widget-form [name="categoryId"]', "home");
  await page.click('#widget-form [type="submit"]');
  await page.locator('#categories [data-id="work"]').click();
  await calendar.waitFor({ state: "hidden" });
  await page.locator('#categories [data-id="home"]').click();
  await calendar.waitFor();
  console.log("通过：主页添加组件不出现在工作分组、刷新保留归属、编辑及拖回主页");
  const first = page.locator("#shortcuts .shortcut").first();
  const firstId = await first.getAttribute("data-layout-item");
  await page.evaluate(() => {
    window.dragTrace = [];
    for (const type of ["dragstart", "dragover", "drop", "dragend"])
      document.addEventListener(type, (event) => {
        window.dragTrace.push({
          type,
          target: event.target.outerHTML?.slice(0, 160),
          x: event.clientX,
          y: event.clientY,
        });
        window.dragTrace = window.dragTrace.slice(-10);
      });
  });
  const firstBox = await first.boundingBox();
  await calendar.locator(".widget-drag").dragTo(first, {
    targetPosition: { x: firstBox.width - 3, y: firstBox.height / 2 },
  });
  try {
    await page.waitForFunction(
      (id) => {
        const nodes = [
          ...document.querySelectorAll("#shortcuts > [data-layout-item]"),
        ].map((node) => node.dataset.layoutItem);
        return nodes.indexOf("widget-calendar") > nodes.indexOf(id);
      },
      firstId,
      { timeout: 5000 },
    );
  } catch (error) {
    console.log(
      await page.evaluate(() => ({
        trace: window.dragTrace,
        toast: document.querySelector("#toast").textContent,
        items: [
          ...document.querySelectorAll("#shortcuts>[data-layout-item]"),
        ].map((node) => node.dataset.layoutItem),
      })),
    );
    throw error;
  }
  await calendar
    .locator(".widget-drag")
    .dragTo(page.locator('#categories [data-id="tools"]'));
  await page.locator('#categories [data-id="tools"]').click();
  await calendar.waitFor();
  await calendar.locator(".widget-edit").click();
  await page.check('#widget-form [name="pinned"]');
  await page.click('#widget-form [type="submit"]');
  await page.locator('#dock [data-widget-id="widget-calendar"]').waitFor();
  await page.locator('#dock [data-widget-id="widget-calendar"]').click();
  await page.locator("#widget-preview-dialog[open] #calendar-days").waitFor();
  await page.keyboard.press("Escape");
  await calendar.waitFor();
  await calendar.locator(".widget-edit").click();
  await page.click("#remove-widget");
  await calendar.waitFor({ state: "hidden" });
  await page
    .locator('#dock [data-widget-id="widget-calendar"]')
    .waitFor({ state: "hidden" });
  await page.click('[data-action="add-widgets"]');
  await page.click('[data-add-widget="calendar"]');
  await calendar.waitFor();
  await page.reload();
  await page.locator('#categories [data-id="tools"]').click();
  await calendar.waitFor();
  await page.click('[data-action="add-shortcut"]');
  await page.fill('#shortcut-form [name="name"]', "组件后的新网站");
  await page.fill('#shortcut-form [name="url"]', "https://example.com/new");
  await page.click('#shortcut-form [type="submit"]');
  const appended = page
    .locator("#shortcuts .shortcut")
    .filter({ has: page.getByLabel("组件后的新网站", { exact: true }) });
  await appended.waitFor();
  const appendedId = await appended.getAttribute("data-layout-item");
  assert.equal(
    await page.evaluate((id) => {
      const nodes = [
        ...document.querySelectorAll("#shortcuts>[data-layout-item]"),
      ].map((node) => node.dataset.layoutItem);
      return nodes.indexOf(id) > nodes.indexOf("widget-calendar");
    }, appendedId),
    true,
    "新增网站必须排在末尾组件之后",
  );
  console.log(
    "通过：统一网格、组件与网站混排、拖动排序、分类移动、组件 Dock 预览、移除恢复及刷新",
  );
  await page.locator('#categories [data-id="home"]').click();
  await page.locator("#shortcuts .todo-card").click();
  await page.fill("#todo-input", "统一布局待办");
  await page.click("#todo-form button");
  await page.keyboard.press("Escape");
  await page
    .locator("#shortcuts #todo-title")
    .filter({ hasText: "1 件待办" })
    .waitFor();
  await page.locator("#section-title").click();
  await page.screenshot({
    path: path.join(root, "test-results", "mixed-workspace.png"),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: path.join(root, "test-results", "mixed-mobile.png"),
    fullPage: true,
  });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  for (const width of [320, 768, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      `视口 ${width} 不得横向溢出`,
    );
  }
  assert.deepEqual(errors, []);
  console.log("通过：组件原有功能、窄屏布局及无页面错误");
} finally {
  await context.close();
}
