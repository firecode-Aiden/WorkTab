import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {mkdtemp, readdir, readFile, writeFile, cp} from 'node:fs/promises';
import path from 'node:path';

// 可选的真实图源验收；不纳入离线回归，截图和浏览器配置只保存到 test-results。
const root=path.resolve(import.meta.dirname,'..');
const extension=await mkdtemp(path.join(root,'test-results/wallpaper-live-extension-'));
await cp(path.join(root,'extension'),extension,{recursive:true});
const manifest=JSON.parse(await readFile(path.join(extension,'manifest.json'),'utf8'));
await writeFile(path.join(extension,'manifest.json'),JSON.stringify({...manifest,host_permissions:['https://www.bing.com/*','https://images.unsplash.com/*']}));
const versions=(await readdir(path.join(process.env.LOCALAPPDATA,'ms-playwright'))).filter(n=>/^chromium-\d+$/.test(n)).sort((a,b)=>Number(b.split('-')[1])-Number(a.split('-')[1]));
const context=await chromium.launchPersistentContext(await mkdtemp(path.join(root,'test-results/wallpaper-live-profile-')),{
  executablePath:process.env.CHROMIUM_PATH||path.join(process.env.LOCALAPPDATA,'ms-playwright',versions[0],'chrome-win64/chrome.exe'),
  headless:true,viewport:{width:1440,height:1000},args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`],
});
try {
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  const page=await context.newPage();
  await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`);
  await page.waitForSelector('#shortcuts .shortcut');
  await page.click('.background-credit');
  await page.waitForFunction(()=>document.querySelectorAll('[data-wallpaper-id]').length===8);
  await page.waitForFunction(()=>[...document.querySelectorAll('#wallpaper-grid img')].slice(0,6).every(img=>img.complete&&img.naturalWidth>0));
  await page.locator('[data-wallpaper-id]').first().click();
  await page.locator('#wallpaper-status').filter({hasText:'壁纸已应用'}).waitFor();
  assert.match(await page.evaluate(async()=> (await chrome.storage.local.get('document')).document.settings.customBackground),/^data:image\/jpeg;base64,/);
  await page.screenshot({path:path.join(root,'test-results/wallpapers-live-bing.png')});
  await page.click('[data-wallpaper-source="unsplash"]');
  await page.waitForFunction(()=>document.querySelectorAll('[data-wallpaper-id^="unsplash:"]').length===8);
  await page.waitForFunction(()=>[...document.querySelectorAll('#wallpaper-grid img')].slice(0,6).every(img=>img.complete&&img.naturalWidth>0));
  await page.screenshot({path:path.join(root,'test-results/wallpapers-live-unsplash.png')});
  await page.locator('[data-wallpaper-id]').nth(3).click();
  await page.locator('#wallpaper-status').filter({hasText:'壁纸已应用'}).waitFor();
  const result=await page.evaluate(async()=> (await chrome.storage.local.get('document')).document.settings);
  assert.match(result.backgroundAttribution.id,/^unsplash:/);
  console.log('通过：真实必应近期八张、Unsplash精选缩略图、两图源实际下载压缩应用');
} finally {await context.close();}
