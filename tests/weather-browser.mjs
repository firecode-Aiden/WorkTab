import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
await mkdir(path.join(root, "test-results"), { recursive: true });
const cache = path.join(process.env.LOCALAPPDATA, "ms-playwright");
const versions = (await readdir(cache)).filter(name => /^chromium-\d+$/.test(name)).sort((a,b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
// 仅测试副本预授权，以便无界面浏览器跳过 Chrome 自身的权限弹窗。
const extension = await mkdtemp(path.join(root, "test-results", "weather-extension-"));
await cp(path.join(root, "extension"), extension, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(extension, "manifest.json"), "utf8"));
manifest.host_permissions = ["https://api.open-meteo.com/*", "https://geocoding-api.open-meteo.com/*"];
await writeFile(path.join(extension, "manifest.json"), JSON.stringify(manifest));
const context = await chromium.launchPersistentContext(await mkdtemp(path.join(root, "test-results", "weather-profile-")), {
  executablePath: process.env.CHROMIUM_PATH || path.join(cache, versions[0], "chrome-win64", "chrome.exe"),
  headless: true, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`], viewport: { width: 1440, height: 1000 },
});
const payload = {
  current: { temperature_2m: 29, relative_humidity_2m: 63, weather_code: 0, wind_speed_10m: 7, wind_direction_10m: 90, pressure_msl: 1009 },
  daily: { time: ["2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16"], weather_code: [0, 0, 0, 2, 2], temperature_2m_max: [30, 31, 29, 28, 27], temperature_2m_min: [25, 25, 24, 23, 22] },
};
let offline = false;
const errors = [];
async function message(page, payload) {
  const response = await page.evaluate(payload => chrome.runtime.sendMessage(payload), payload);
  assert.equal(response.ok, true, response.error);
  return response.data;
}
try {
  await context.route("https://**.open-meteo.com/**", async route => {
    if (offline) return route.abort();
    const url = new URL(route.request().url());
    let body = payload;
    if (url.hostname === "geocoding-api.open-meteo.com") {
      const query = url.searchParams.get("name");
      body = query === "无匹配" ? {} : { results: [
        { name: query === "北京" ? "北京" : "香港", latitude: query === "北京" ? 39.9 : 22.28, longitude: query === "北京" ? 116.4 : 114.17, country: "中国", admin1: query === "北京" ? "北京市" : "香港" },
        { name: "同名城市", latitude: 10, longitude: 20, country: "其他国家" },
      ] };
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`);
  await page.waitForSelector("#shortcuts .shortcut");
  assert.equal(await page.locator("#shortcuts .weather-widget").count(), 0);
  await page.click('[data-action="add-widgets"]');
  await page.click('[data-add-widget="weather"]');
  await page.locator("#widget-dialog[open] #weather-settings").waitFor();
  await page.fill("#weather-query", "香港");
  await page.click("#weather-search");
  await page.locator(".weather-city-result").first().waitFor({ timeout: 20000 });
  assert.match(await page.locator(".weather-city-result").first().textContent(), /中国/);
  await page.locator(".weather-city-result").first().click();
  await page.check('#widget-form [name="pinned"]');
  await page.click('#widget-form [type="submit"]');
  await page.locator("#weather-card .weather-temperature").waitFor({ timeout: 20000 });
  assert.equal(await page.locator(".weather-temperature").textContent(), "29°");
  assert.equal(await page.locator(".weather-day").count(), 5);
  assert.match(await page.locator(".weather-metrics").textContent(), /63%/);
  await page.reload();
  await page.locator(".weather-temperature").waitFor();
  const saved = (await message(page, { type: "state" })).document.widgets.find(item => item.type === "weather");
  assert.equal(saved.location.name, "香港");
  assert.equal(saved.location.latitude, 22.28);
  await page.click('#dock [data-widget-id="widget-weather"]');
  await page.locator("#widget-preview-dialog[open] .weather-temperature").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#shortcuts .weather-temperature").waitFor();
  console.log("通过：添加天气、搜索选择地点、气象指标、五日预报、刷新持久化及 Dock 预览");

  await page.click("#shortcuts .weather-place");
  await page.fill("#weather-query", "无匹配");
  await page.press("#weather-query", "Enter");
  await page.getByText("没有找到城市，可以尝试英文名称，如 Hong Kong。", { exact: true }).waitFor();
  await page.fill("#weather-query", "北京");
  await page.click("#weather-search");
  await page.locator(".weather-city-result").first().waitFor();
  await page.locator(".weather-city-result").first().click();
  await page.click('#widget-form [type="submit"]');
  await page.locator(".weather-place").filter({ hasText: "北京" }).waitFor();
  await page.locator(".weather-temperature").waitFor();
  offline = true;
  await page.click('[aria-label="刷新天气"]');
  await page.locator(".weather-stale").waitFor();
  assert.equal(await page.locator(".weather-temperature").textContent(), "29°");
  offline = false;
  await page.click('[aria-label="刷新天气"]');
  await page.locator(".weather-stale").waitFor({ state: "hidden" });
  console.log("通过：空搜索、更换地点、网络失败保留缓存、手动刷新恢复");

  const widget = page.locator('#shortcuts [data-layout-item="widget-weather"]');
  await widget.locator(".widget-drag").dragTo(page.locator('#categories [data-id="work"]'));
  await page.click('#categories [data-id="work"]');
  await widget.waitFor();
  await page.click('[data-action="manage-category"]');
  await page.fill('#category-form [name="name"]', "工作空间");
  await page.click('#category-form [type="submit"]');
  await page.locator('#categories [data-id="work"]').filter({ hasText: "工作空间" }).waitFor();
  await page.click('[data-action="manage-category"]');
  await page.click("#delete-category");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator('#categories [data-id="work"]').count(), 1, "取消删除必须保留分类");
  await page.click("#delete-category");
  await page.click("#confirm-button");
  await page.locator('#categories [data-id="work"]').waitFor({ state: "hidden" });
  await widget.waitFor();
  let doc = (await message(page, { type: "state" })).document;
  assert.equal(doc.widgets.find(item => item.type === "weather").categoryId, "home");
  assert.equal(doc.shortcuts.some(item => !item.deleted && item.categoryId === "work"), false);
  await page.reload();
  await widget.waitFor();
  assert.equal(await page.locator('#categories [data-id="work"]').count(), 0);
  assert.equal(await page.locator("#manage-category").isVisible(), true, "主页也有分类管理入口");
  await page.locator('#categories [data-id="tools"]').click({ button: "right" });
  await page.locator("#category-dialog[open] #delete-category").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#section-title").click();
  console.log("通过：天气拖动分类、分类改名、取消删除、删除后内容移回主页、刷新保留结果及右键入口");

  for (const width of [320,390,768,1024,1440,1920]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px不得横向溢出`);
    const overflow = await page.locator("#weather-card").evaluate(card => {
      const bounds = card.getBoundingClientRect();
      return [...card.querySelectorAll(".weather-temperature,.weather-metrics b,.weather-metrics span,.weather-day svg,.weather-day span,.weather-day small,.weather-footer")].filter(node => {
        const r=node.getBoundingClientRect(); return r.top<bounds.top-1 || r.bottom>bounds.bottom+1 || r.left<bounds.left-1 || r.right>bounds.right+1;
      }).map(node => node.textContent);
    });
    assert.deepEqual(overflow, [], `${width}px天气内容不得裁切`);
    if ([390,1440,1920].includes(width)) await widget.screenshot({ path: path.join(root,"test-results",`weather-${width}.png`) });
  }
  await page.setViewportSize({ width:1440, height:1000 });
  await widget.locator(".widget-edit").click();
  await page.click("#remove-widget");
  await widget.waitFor({ state: "hidden" });
  await page.locator('#dock [data-widget-id="widget-weather"]').waitFor({ state: "hidden" });
  await page.click('[data-action="add-widgets"]');
  await page.click('[data-add-widget="weather"]');
  await page.keyboard.press("Escape");
  await page.locator('#shortcuts [data-action="weather-settings"]').filter({ hasText: "设置地点" }).waitFor();
  assert.deepEqual(errors, []);
  console.log("通过：六种窗口宽度、天气图标和文字无裁切、移除与恢复、无页面错误");
} finally { await context.close(); }
