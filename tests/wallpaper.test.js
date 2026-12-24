import test from 'node:test';
import assert from 'node:assert/strict';
import * as wallpapers from '../extension/wallpaper-data.js';
import { createDefaultDocument, applyOperation, validateDocument, mergeDocuments } from '../extension/model.js';

const payload = { images: [{ urlbase: '/th?id=OHR.Lake_ZH-CN123', title: '湖畔', copyright: '© 摄影师', copyrightlink: 'https://www.bing.com/search?q=lake' }] };
test('必应图片地址仅接受本站固定图片路径，保留标题和出处', () => {
  const [item] = wallpapers.parseBingWallpapers(payload);
  assert.equal(item.title, '湖畔');
  assert.equal(new URL(item.image).origin, 'https://www.bing.com');
  assert.match(item.thumbnail, /w=480&h=270/);
  for (const urlbase of ['https://evil.test/a', '//evil.test/a', '/other?id=x', '/th?id=evil&redirect=x']) {
    assert.deepEqual(wallpapers.parseBingWallpapers({ images: [{ ...payload.images[0], urlbase }] }), []);
  }
  assert.deepEqual(wallpapers.parseBingWallpapers({}), []);
});
test('随机壁纸避开当前项且处理空集合', () => {
  assert.equal(wallpapers.randomWallpaper([{id:'a'},{id:'b'}], 'a').id, 'b');
  assert.equal(wallpapers.randomWallpaper([], 'a'), null);
});
test('精选来源可直接浏览，下载检查权限并拒绝不安全URL', async () => {
  let requests = 0;
  const service = wallpapers.createWallpaperService({ hasPermission: async () => false, fetchImpl: async () => { requests++; } });
  await assert.rejects(() => service.list('bing'), /权限/);
  const items = await service.list('unsplash');
  assert.ok(items.length >= 6);
  await assert.rejects(() => service.download(items[0]), /权限/);
  await assert.rejects(() => service.download({...items[0],image:'https://evil.test/a.jpg'}), /地址/);
  assert.equal(requests, 0);
});
test('下载限制格式、大小、状态并省略凭证与重定向', async () => {
  let response, options;
  const service = wallpapers.createWallpaperService({ hasPermission: async () => true, fetchImpl: async (url, opts) => { options = opts; return response; } });
  const item = (await service.list('unsplash'))[0];
  response = new Response(new Uint8Array([1,2,3]), { headers: {'content-type':'image/jpeg'} });
  assert.equal((await service.download(item)).size, 3);
  assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error');
  response = new Response('bad', {status:503});
  await assert.rejects(() => service.download(item), /503/);
  response = new Response('<svg/>', {headers:{'content-type':'image/svg+xml'}});
  await assert.rejects(() => service.download(item), /格式/);
  response = new Response('x', {headers:{'content-type':'image/jpeg','content-length':'25000001'}});
  await assert.rejects(() => service.download(item), /25 MB/);
  response = new Response(new Uint8Array(25000001), {headers:{'content-type':'image/jpeg'}});
  await assert.rejects(() => service.download(item), /25 MB/);
});
test('壁纸出处参与备份和合并，部分更新保留其他偏好', () => {
  const doc = createDefaultDocument();
  const attribution = {id:'bing:x',title:'湖畔',credit:'© 摄影师',url:'https://www.bing.com/search?q=lake'};
  const updated = applyOperation(doc,{type:'settings',value:{background:'custom',customBackground:'data:image/jpeg;base64,AAAA',backgroundAttribution:attribution}});
  assert.equal(updated.settings.engine, doc.settings.engine);
  assert.equal(updated.settings.overlay, doc.settings.overlay);
  assert.deepEqual(validateDocument(JSON.parse(JSON.stringify(updated))).settings.backgroundAttribution, attribution);
  assert.deepEqual(mergeDocuments(doc,updated).settings.backgroundAttribution,attribution);
  assert.throws(() => applyOperation(updated,{type:'settings',value:{backgroundAttribution:{...attribution,url:'javascript:alert(1)'}}}), /出处/);
});
test('下载正文网络中断时提供中文重试提示', async () => {
  const service = wallpapers.createWallpaperService({fetchImpl:async()=>new Response(new ReadableStream({start(controller){controller.error(new TypeError('broken stream'));}}),{headers:{'content-type':'image/jpeg'}})});
  const item = (await service.list('unsplash'))[0];
  await assert.rejects(()=>service.download(item),/中断|网络/);
});
