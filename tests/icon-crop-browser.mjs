import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir } from "node:fs/promises";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..");
await mkdir(path.join(root, "test-results"), { recursive: true });
const cache = path.join(process.env.LOCALAPPDATA, "ms-playwright");
const versions = (await readdir(cache)).filter(name => /^chromium-\d+$/.test(name)).sort((a,b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
const extension = path.join(root, "extension");
const context = await chromium.launchPersistentContext(await mkdtemp(path.join(root, "test-results", "crop-profile-")), {
  executablePath: process.env.CHROMIUM_PATH || path.join(cache, versions[0], "chrome-win64", "chrome.exe"), headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`], viewport: { width: 1440, height: 1000 },
});
const errors = [];
let external = 0;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200" onload="window.svgExecuted=true">
<style>.red { fill: #ff0000; } .green {fill:#00ff00} @import url('https://crop-test.invalid/style');</style>
<script>window.svgExecuted=true</script><image href="https://crop-test.invalid/image" width="400" height="200"/>
<rect class="red" width="200" height="200"/><rect class="green" x="200" width="200" height="200"/>
<foreignObject width="400" height="200"><div xmlns="http://www.w3.org/1999/xhtml">bad</div></foreignObject></svg>`;
async function upload(page, buffer, name = "logo.svg", mimeType = "image/svg+xml") {
  await page.setInputFiles("#shortcut-icon-upload", { name, mimeType, buffer });
}
async function pixel(page, x, y) {
  return page.locator("#icon-preview img").evaluate(async (image, [x,y]) => {
    await image.decode();
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 128;
    canvas.getContext("2d").drawImage(image, 0, 0);
    return [...canvas.getContext("2d").getImageData(x,y,1,1).data];
  }, [x,y]);
}
try {
  await context.route("https://crop-test.invalid/**", route => { external++; return route.abort(); });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`);
  await page.waitForSelector("#shortcuts .shortcut");
  await page.locator('#shortcuts [data-shortcut-id="docs"]').click({ button: "right" });
  await page.check('#shortcut-form [name="iconType"][value="upload"]');
  await page.check('#shortcut-form [name="iconTransparent"]');
  await upload(page, Buffer.from(svg));
  await page.locator("#icon-crop-dialog[open]").waitFor({ timeout: 8000 });
  await page.click("#icon-crop-apply");
  await page.locator("#icon-preview img").waitFor();
  const original = await page.locator("#icon-preview img").getAttribute("src");
  assert.equal((await pixel(page, 0, 0))[3], 0, "完整模式保留透明边缘");
  assert.deepEqual(await pixel(page, 32,64), [255,0,0,255], "SVG 的 class 样式应保留");
  assert.deepEqual(await pixel(page, 96,64), [0,255,0,255]);
  assert.equal(await page.evaluate(() => window.svgExecuted), undefined);
  assert.equal(external, 0, "SVG 不发起外部资源请求");
  await page.click("#crop-shortcut-icon");
  await page.locator("#icon-crop-dialog[open]").waitFor();
  await page.click("#icon-crop-fill");
  const box = await page.locator("#icon-crop-canvas").boundingBox();
  await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, box.y + box.height/2, { steps: 8 });
  await page.mouse.up();
  await page.click("#icon-crop-apply");
  assert.deepEqual(await pixel(page, 96,64), [255,0,0,255], "拖动后选取左侧区域");
  const cropped = await page.locator("#icon-preview img").getAttribute("src");
  assert.notEqual(cropped, original);
  await upload(page, Buffer.from(svg));
  await page.locator("#icon-crop-dialog[open]").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#icon-preview img").getAttribute("src"), cropped, "取消上传裁剪保留旧图标");
  await upload(page, Buffer.from("<svg bad"));
  await page.getByText("SVG 图标格式不正确", { exact: true }).waitFor();
  assert.equal(await page.locator("#icon-preview img").getAttribute("src"), cropped);
  await upload(page, Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <style>.chosen {fill:red} rect {fill:blue} .important {fill:lime !important}</style>
    <rect class="chosen" width="64" height="128"/>
    <rect class="important" x="64" width="64" height="128" style="fill:blue"/>
    <rect width="128" height="128" fill="black" style="display:none"/>
    <rect width="128" height="128" fill="black" visibility="hidden"/>
  </svg>`));
  await page.locator('#icon-crop-dialog[open]').waitFor();
  await page.click('#icon-crop-apply');
  assert.deepEqual(await pixel(page, 32,64), [255,0,0,255], "保留选择器优先级和隐藏图形");
  assert.deepEqual(await pixel(page, 96,64), [0,255,0,255], "保留重要声明的优先级");
  console.log("通过：SVG 上传、class 样式、透明像素、静态清理、拖动裁剪、取消与失败保留");

  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas"); canvas.width = 400; canvas.height = 200;
    const ctx = canvas.getContext("2d"); ctx.fillStyle = "blue"; ctx.fillRect(0,0,400,200);
    ctx.fillStyle = "yellow"; ctx.fillRect(0,0,200,200);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await upload(page, Buffer.from(png,"base64"), "wide.png", "image/png");
  await page.locator("#icon-crop-dialog[open]").waitFor();
  await page.click("#icon-crop-fill");
  await page.locator("#icon-crop-canvas").focus();
  for (let i=0;i<16;i++) await page.keyboard.press("ArrowLeft");
  await page.click("#icon-crop-apply");
  assert.deepEqual(await pixel(page, 32,64), [0,0,255,255], "方向键可以选择右侧区域");
  await page.click("#crop-shortcut-icon");
  await page.locator("#icon-crop-dialog[open]").waitFor();
  await page.locator("#icon-crop-zoom").fill("3");
  await page.locator("#icon-crop-zoom").dispatchEvent("input");
  assert.match(await page.locator("#icon-crop-zoom-value").textContent(), /300/);
  await page.click("#icon-crop-reset");
  assert.equal(await page.locator("#icon-crop-zoom").inputValue(), "1");
  for (const width of [320,390,768,1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.locator("#icon-crop-dialog").evaluate(node => node.scrollWidth <= node.clientWidth), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if ([390,1440].includes(width)) await page.screenshot({ path: path.join(root,"test-results",`icon-crop-${width}.png`) });
  }
  await page.click("#icon-crop-cancel");
  await page.setViewportSize({width:1440,height:1000});
  await page.check('#shortcut-form [name="pinned"]');
  await page.click('#shortcut-form [type="submit"]');
  await page.locator("#shortcut-dialog").waitFor({state:"hidden"});
  await page.reload();
  await page.locator('#shortcuts [data-shortcut-id="docs"] img').waitFor();
  const saved = await page.locator('#shortcuts [data-shortcut-id="docs"] img').getAttribute("src");
  assert.equal(await page.locator('#dock [data-shortcut-id="docs"] img').getAttribute("src"), saved);
  assert.match(saved, /^data:image\/png/);
  await page.locator('#shortcuts [data-shortcut-id="docs"]').click({button:"right"});
  await page.click("#crop-shortcut-icon");
  await page.locator("#icon-crop-dialog[open]").waitFor();
  await page.click("#icon-crop-apply");
  assert.equal(await page.locator("#icon-preview img").getAttribute("src"), saved, "刷新后可再次裁剪保存图标");
  assert.deepEqual(errors, []);
  console.log("通过：位图裁剪、方向键、缩放重置、窄屏、保存刷新、Dock 与再次裁剪");
} finally { await context.close(); }
