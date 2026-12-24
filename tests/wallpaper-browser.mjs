import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, mkdir, readFile, writeFile, cp } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
await mkdir(path.join(root, 'test-results'), {recursive:true});
const manifest = JSON.parse(await readFile(path.join(root, 'extension/manifest.json'),'utf8'));
assert.equal(manifest.host_permissions, undefined, '交付扩展不预授权图源');
const extension = await mkdtemp(path.join(root, 'test-results/wallpaper-extension-'));
await cp(path.join(root,'extension'), extension, {recursive:true});
await writeFile(path.join(extension,'manifest.json'), JSON.stringify({...manifest,host_permissions:['https://www.bing.com/*','https://images.unsplash.com/*']}));
const versions = (await readdir(path.join(process.env.LOCALAPPDATA,'ms-playwright'))).filter(n => /^chromium-\d+$/.test(n)).sort((a,b)=>Number(b.split('-')[1])-Number(a.split('-')[1]));
const executablePath = process.env.CHROMIUM_PATH || path.join(process.env.LOCALAPPDATA,'ms-playwright',versions[0],'chrome-win64/chrome.exe');
const context = await chromium.launchPersistentContext(await mkdtemp(path.join(root,'test-results/wallpaper-profile-')),{
  executablePath, headless:true, viewport:{width:1440,height:1000},
  args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`],
});
const errors=[];
context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
let failDownload=false, slowDownload=false, failList=false;
const photo = await readFile(path.join(root,'extension/assets/coast.jpg'));
await context.route('https://www.bing.com/**',async route=>{
  if (route.request().url().includes('HPImageArchive')) {
    if (failList) return route.fulfill({status:503,body:'unavailable'});
    return route.fulfill({contentType:'application/json',body:JSON.stringify({images:[1,2,3].map(i=>({urlbase:`/th?id=OHR.Test${i}_ZH-CN123`,title:`风景 ${i}`,copyright:`© 测试作者 ${i}`,copyrightlink:`https://www.bing.com/search?q=test${i}`}))})});
  }
  if (route.request().url().includes('1920x1080')) {
    if (slowDownload) await new Promise(resolve=>setTimeout(resolve,650));
    if (failDownload) return route.fulfill({status:503,body:'failed'});
  }
  try { await route.fulfill({contentType:'image/jpeg',body:photo}); } catch { /* 关闭面板取消请求。 */ }
});
await context.route('https://images.unsplash.com/**',route=>route.fulfill({contentType:'image/jpeg',body:photo}));
try {
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  const url=`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`;
  const page=await context.newPage();
  await page.goto(url);
  await page.waitForSelector('#shortcuts .shortcut');
  await page.click('[data-action="wallpapers"]');
  await page.waitForSelector('#wallpaper-dialog[open]');
  await page.waitForSelector('[data-wallpaper-id]');
  assert.equal(await page.locator('[data-wallpaper-id]').count(),3);
  await page.screenshot({path:path.join(root,'test-results/wallpapers-desktop.png')});
  const other=await context.newPage(); await other.goto(url);
  await other.waitForSelector('#shortcuts .shortcut');
  await other.selectOption('#search-engine','bing');
  await other.waitForFunction(async()=> (await chrome.storage.local.get('document')).document?.settings.engine==='bing');
  await page.locator('[data-wallpaper-id]').first().click();
  await page.getByText('壁纸已应用', {exact:false}).waitFor();
  const saved=await page.evaluate(async()=> (await chrome.storage.local.get('document')).document.settings);
  assert.equal(saved.background,'custom'); assert.match(saved.customBackground,/^data:image\/jpeg;base64,/);
  assert.equal(saved.backgroundAttribution.title,'风景 1'); assert.equal(saved.engine,'bing');
  await other.waitForFunction(()=>document.querySelector('#wallpaper').style.backgroundImage.includes('data:image/jpeg'));
  await page.click('#wallpaper-random');
  await page.waitForFunction(()=>document.querySelector('[data-wallpaper-id][aria-pressed="true"]')?.dataset.wallpaperId!=='bing:/th?id=OHR.Test1_ZH-CN123');
  const before=await page.evaluate(async()=> (await chrome.storage.local.get('document')).document.settings);
  failDownload=true;
  await page.locator('[data-wallpaper-id]').first().click();
  await page.locator('#wallpaper-status').filter({hasText:'503'}).waitFor();
  assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('document')).document.settings),before);
  failDownload=false; slowDownload=true;
  await page.locator('[data-wallpaper-id]').first().click();
  await page.locator('#wallpaper-status').filter({hasText:'正在下载'}).waitFor();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('document')).document.settings),before);
  slowDownload=false;
  await page.click('[data-action="wallpapers"]');
  await page.waitForSelector('[data-wallpaper-id]');
  failList=true; await page.click('#wallpaper-refresh');
  await page.locator('#wallpaper-status').filter({hasText:'503'}).waitFor();
  failList=false; await page.click('#wallpaper-refresh');
  await page.waitForSelector('[data-wallpaper-id]');
  await page.click('[data-wallpaper-source="unsplash"]');
  await page.waitForFunction(()=>document.querySelectorAll('[data-wallpaper-id]').length===8);
  await page.locator('[data-wallpaper-id]').first().click();
  await page.waitForFunction(()=>document.querySelector('[data-wallpaper-id][aria-pressed="true"]')?.dataset.wallpaperId.startsWith('unsplash:'));
  await page.setViewportSize({width:520,height:820});
  await page.screenshot({path:path.join(root,'test-results/wallpapers-mobile.png')});
  assert.ok(await page.evaluate(()=>document.querySelector('#wallpaper-dialog').scrollWidth<=document.querySelector('#wallpaper-dialog').clientWidth));
  await page.keyboard.press('Escape');
  await context.setOffline(true); await page.reload();
  await page.waitForSelector('#shortcuts .shortcut');
  assert.ok(await page.evaluate(()=>document.querySelector('#wallpaper').style.backgroundImage.includes('data:image/jpeg')));
  await context.setOffline(false);
  await page.setViewportSize({width:1440,height:1000});
  await page.click('[data-action="settings"]');
  await page.click('#settings-dialog [data-action="wallpapers"]');
  await page.waitForSelector('#wallpaper-dialog[open]');
  assert.equal(await page.locator('#settings-dialog').evaluate(node=>node.open),false);
  // close 事件晚于 close()，立刻重新打开时不能让旧事件取消新请求。
  await page.evaluate(()=>{
    document.querySelector('#wallpaper-dialog').close();
    document.querySelector('.background-credit').click();
  });
  await page.waitForFunction(()=>document.querySelector('#wallpaper-dialog').open && document.querySelectorAll('[data-wallpaper-id]').length===3 && !document.querySelector('#wallpaper-random').disabled,{},{timeout:5000});
  await page.evaluate(()=>{window.wallpaperPermissionRequest=chrome.permissions.request;chrome.permissions.request=()=>Promise.resolve(false);});
  await page.click('#wallpaper-refresh');
  await page.locator('#wallpaper-status').filter({hasText:'未获得图源访问权限'}).waitFor();
  assert.equal(await page.locator('[data-wallpaper-id]').count(),0);
  await page.evaluate(()=>{chrome.permissions.request=window.wallpaperPermissionRequest;delete window.wallpaperPermissionRequest;});
  await page.click('[data-wallpaper-source="bing"]');
  await page.waitForSelector('[data-wallpaper-id]');
  await page.keyboard.press('Escape');
  await page.click('[data-action="settings"]');
  await page.setInputFiles('#background-upload',path.join(root,'extension/assets/icon128.png'));
  await page.getByText('背景已准备好，点击「保存设置」应用。',{exact:true}).waitFor();
  await page.click('#appearance-form button[type="submit"]');
  await page.waitForFunction(async()=> (await chrome.storage.local.get('document')).document.settings.backgroundAttribution===null);
  assert.deepEqual(await page.evaluate(async()=> (await chrome.storage.local.get('document')).document.settings.backgroundAttribution),null);
  assert.deepEqual(errors,[]);
  console.log('通过：壁纸面板、来源、应用、随机、跨页偏好保留、失败保留、关闭取消、离线刷新和窄屏');
} finally { await context.close(); }
