import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir } from "node:fs/promises";
import path from "node:path";

const root=path.resolve(import.meta.dirname,"..");
await mkdir(path.join(root,"test-results"),{recursive:true});
const cache=path.join(process.env.LOCALAPPDATA,"ms-playwright");
const versions=(await readdir(cache)).filter(name=>/^chromium-\d+$/.test(name)).sort((a,b)=>Number(b.split("-")[1])-Number(a.split("-")[1]));
const extension=path.join(root,"extension");
const context=await chromium.launchPersistentContext(await mkdtemp(path.join(root,"test-results","category-profile-")),{
  executablePath:process.env.CHROMIUM_PATH||path.join(cache,versions[0],"chrome-win64","chrome.exe"),headless:true,
  args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`],viewport:{width:1440,height:1000},
});
const errors=[];
async function state(page) {return (await page.evaluate(()=>chrome.runtime.sendMessage({type:"state"}))).data.document;}
async function category(page,id) {await page.locator(`#categories [data-id="${id}"]`).click();}
try {
 const worker=context.serviceWorkers()[0]||await context.waitForEvent("serviceworker");
 const page=await context.newPage();
 page.on("pageerror",error=>errors.push(error.message));
 await page.goto(`chrome-extension://${new URL(worker.url()).hostname}/newtab.html`);
 await page.waitForSelector("#shortcuts .shortcut");
 await category(page,"work");
 await page.click('[data-action="add-shortcut"]');
 await page.fill('#shortcut-form [name="name"]',"多分类测试");
 await page.fill('#shortcut-form [name="url"]',"https://example.com/multi");
 assert.equal(await page.locator('#shortcut-category [name="categoryIds"]:checked').count(),1);
 await page.click('#shortcut-form [type="submit"]');
 await page.locator('#shortcut-dialog').waitFor({state:"hidden"});
 const item=(await state(page)).shortcuts.find(item=>item.name==="多分类测试");
 const tile=page.locator(`#shortcuts [data-layout-item="${item.id}"]`);
 await tile.waitFor();
 await category(page,"home");
 assert.equal(await tile.count(),0,"仅工作归属的网站不得出现在主页");
 await category(page,"work");
 await tile.locator("a").dragTo(page.locator('#categories [data-id="home"]'));
 await tile.waitFor();
 await category(page,"home");
 await tile.waitFor();
 await tile.click({button:"right"});
 assert.equal(await page.locator('#shortcut-category [value="work"]').isChecked(),true);
 assert.equal(await page.locator('#shortcut-category [value="home"]').isChecked(),true);
 await page.check('#shortcut-category [value="tools"]');
 await page.fill('#shortcut-form [name="name"]',"三个分类共享的网站");
 await page.click('#shortcut-form [type="submit"]');
 await page.locator('#shortcut-dialog').waitFor({state:"hidden"});
 for(const id of ["home","work","tools"]) {
  await category(page,id);
  await tile.waitFor();
  assert.match(await tile.textContent(),/三个分类共享的网站/);
 }
 let doc=await state(page);
 assert.equal(doc.shortcuts.filter(entry=>entry.id===item.id).length,1,"多个分类共享同一条目");
 assert.deepEqual(doc.shortcuts.find(entry=>entry.id===item.id).categoryIds,["home","tools","work"]);
 await tile.click({button:"right"});
 for(const input of await page.locator('#shortcut-category input').all()) await input.uncheck();
 await page.click('#shortcut-form [type="submit"]');
 await page.getByText("请至少选择一个分类",{exact:true}).waitFor();
 await page.check('#shortcut-category [value="home"]');
 await page.check('#shortcut-category [value="tools"]');
 await page.check('#shortcut-category [value="work"]');
 await page.click('#shortcut-form [type="submit"]');
 await page.locator('#shortcut-dialog').waitFor({state:"hidden"});
 await tile.click({button:"right"});
 await page.screenshot({path:path.join(root,"test-results","multi-category-editor.png")});
 await page.keyboard.press("Escape");
 console.log("通过：主页独立、多分类勾选、拖动增加归属、共享修改、至少一个分类校验");

 await category(page,"work");
 await page.click('[data-action="manage-category"]');
 await page.click("#delete-category");
 await page.click("#confirm-button");
 await page.locator('#categories [data-id="work"]').waitFor({state:"hidden"});
 doc=await state(page);
 assert.deepEqual(doc.shortcuts.find(entry=>entry.id===item.id).categoryIds,["home","tools"]);
 await category(page,"home");
 await page.click('[data-action="manage-category"]');
 await page.click("#delete-category");
 await page.click("#confirm-button");
 await page.locator('#categories [data-id="home"]').waitFor({state:"hidden"});
 await page.reload();
 await page.waitForSelector("#categories .nav-item");
 assert.equal(await page.locator('#categories [data-id="home"]').count(),0,"删除的主页不能在刷新时复活");
 await category(page,"tools");
 await tile.waitFor();
 doc=await state(page);
 assert.deepEqual(doc.shortcuts.find(entry=>entry.id===item.id).categoryIds,["tools"]);
 for(const id of doc.categories.filter(entry=>!entry.deleted&&entry.id!=="tools").map(entry=>entry.id)) {
  const result=await page.evaluate(id=>chrome.runtime.sendMessage({type:"mutate",operation:{type:"delete-category",id}}),id);
  assert.equal(result.ok,true,result.error);
 }
 await page.locator('#categories .nav-item').waitFor();
 await page.click('[data-action="manage-category"]');
 await page.click("#delete-category");
 await page.getByText("最后一个分类不能删除",{exact:true}).waitFor();
 await page.keyboard.press("Escape");
 for(const width of [320,390,768,1440]) {
  await page.setViewportSize({width,height:1000});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`${width}px不得横向溢出`);
 }
 assert.deepEqual(errors,[]);
 console.log("通过：删除分类保留其余归属、主页可删除、刷新保留删除、最后分类保护、窄屏无溢出");
} finally {await context.close();}
