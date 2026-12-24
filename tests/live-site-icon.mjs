import { chromium } from "playwright";
import assert from "node:assert/strict";
import {
  mkdtemp,
  readdir,
  mkdir,
  cp,
  readFile,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

// 需联网；只读取用户反馈的网站，不写入网站或真实云盘。
const root = path.resolve(import.meta.dirname, "..");
await mkdir(path.join(root, "test-results"), { recursive: true });
const cache = path.join(process.env.LOCALAPPDATA, "ms-playwright");
const versions = (await readdir(cache))
  .filter((name) => /^chromium-\d+$/.test(name))
  .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
const executablePath =
  process.env.CHROMIUM_PATH ||
  path.join(cache, versions[0], "chrome-win64", "chrome.exe");
const extension = await mkdtemp(
  path.join(root, "test-results", "live-icon-extension-"),
);
await cp(path.join(root, "extension"), extension, { recursive: true });
const manifest = JSON.parse(
  await readFile(path.join(extension, "manifest.json"), "utf8"),
);
manifest.host_permissions = ["https://ronvip.pages.dev/*"];
await writeFile(
  path.join(extension, "manifest.json"),
  JSON.stringify(manifest),
);
const profile = await mkdtemp(
  path.join(root, "test-results", "live-icon-profile-"),
);
const context = await chromium.launchPersistentContext(profile, {
  executablePath,
  headless: true,
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
  ],
  viewport: { width: 1280, height: 1000 },
});
try {
  const worker =
    context.serviceWorkers()[0] ||
    (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  await page.goto(
    `chrome-extension://${new URL(worker.url()).hostname}/newtab.html`,
  );
  await page.waitForSelector("#shortcuts .shortcut");
  await page.click('[data-action="add-shortcut"]');
  await page.fill('#shortcut-form [name="name"]', "RonVIP");
  await page.fill(
    '#shortcut-form [name="url"]',
    "https://ronvip.pages.dev/?ref=RP0Z1X65464L170L5A",
  );
  await page
    .locator('#shortcut-form [name="iconType"][value="website"]')
    .check();
  await page.click("#fetch-shortcut-icon");
  await page.waitForFunction(
    () =>
      document
        .querySelector("#icon-preview img")
        ?.src.startsWith("data:image/png;base64,"),
    null,
    { timeout: 30000 },
  );
  const image = await page.locator("#icon-preview img").getAttribute("src");
  assert.ok(image.length < 100000);
  await page.screenshot({
    path: path.join(root, "test-results", "ronvip-icon.png"),
  });
  await page.click('#shortcut-form button[type="submit"]');
  await page.reload();
  assert.equal(
    await page
      .locator("#shortcuts")
      .getByLabel("RonVIP", { exact: true })
      .locator("img")
      .getAttribute("src"),
    image,
  );
  console.log(
    "通过：实际 ronvip.pages.dev SVG 图标获取、PNG 转换、保存与刷新持久化",
  );
} finally {
  await context.close();
}
