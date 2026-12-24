import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createDefaultDocument, applyOperation } from "../extension/model.js";

async function api() {
  assert.ok(existsSync(new URL("../extension/toolbar-data.js", import.meta.url)), "工具栏快捷方式功能应存在");
  return import("../extension/toolbar-data.js");
}

test("当前标签页保留完整网址，标题为空时使用域名，长标题符合名称限制", async () => {
  const { tabDetails } = await api();
  assert.deepEqual(tabDetails({ url: "https://example.com/path?q=1#part", title: " 页面标题 " }), { url: "https://example.com/path?q=1#part", name: "页面标题" });
  assert.equal(tabDetails({ url: "https://example.com/" }).name, "example.com");
  assert.equal(tabDetails({ url: "https://example.com/", title: "字".repeat(90) }).name.length, 60);
  for (const url of ["chrome://settings/", "file:///a", "https://user:password@example.com/"])
    assert.throws(() => tabDetails({ url }), /HTTP|当前页面/);
});

test("新增网页支持多分类、文字图标、队尾排序且不修改原数据", async () => {
  const { saveTabShortcut } = await api();
  const doc = createDefaultDocument();
  const result = saveTabShortcut(doc, { name: " 新网页 ", url: "https://example.com/a", categoryIds: ["work", "home"] });
  const item = result.document.shortcuts.find(entry => entry.id === result.id);
  assert.equal(result.existing, false);
  assert.equal(item.name, "新网页");
  assert.deepEqual(item.categoryIds, ["home", "work"]);
  assert.equal(item.iconType, "text");
  assert.equal(item.iconTransparent, false);
  assert.equal(item.pinned, false);
  assert.equal(item.folderId, "");
  assert.ok(item.order > Math.max(...doc.shortcuts.map(entry => entry.order)));
  assert.equal(doc.shortcuts.some(entry => entry.id === item.id), false);
});

test("工具栏成功获取网站图标后默认保存透明背景", async () => {
  const { saveTabShortcut } = await api();
  const iconImage = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/p8AAAAASUVORK5CYII=";
  const result = saveTabShortcut(createDefaultDocument(), { name: "网站图标", url: "https://example.com/icon", iconImage });
  const item = result.document.shortcuts.find(entry => entry.id === result.id);
  assert.equal(item.iconType, "website");
  assert.equal(item.iconTransparent, true);
  assert.equal(item.iconImage, iconImage);
});

test("重复完整网址只补充分类，保留名称、图标、分组和固定状态", async () => {
  const { saveTabShortcut } = await api();
  let doc = createDefaultDocument();
  const original = doc.shortcuts.find(item => item.id === "docs");
  doc = applyOperation(doc, { type: "save-folder", value: { id: "group", name: "资料", categoryId: "work", memberIds: [original.id], pinned: false } });
  const result = saveTabShortcut(doc, { name: "覆盖名", url: original.url, categoryIds: ["code"] });
  const item = result.document.shortcuts.find(entry => entry.id === original.id);
  assert.equal(result.existing, true);
  assert.equal(result.document.shortcuts.length, doc.shortcuts.length);
  for (const key of ["name", "icon", "color", "pinned"]) assert.equal(item[key], original[key]);
  assert.equal(item.folderId, "group");
  assert.ok(item.categoryIds.includes("code"));
  for (const categoryId of original.categoryIds) assert.ok(item.categoryIds.includes(categoryId));
});

test("一键添加已有快捷方式时保留原分类", async () => {
  const { saveTabShortcut } = await api();
  const value = { name: "网页", url: "https://example.com/once" };
  const first = saveTabShortcut(createDefaultDocument(), { ...value, categoryIds: ["work"] });
  const repeat = saveTabShortcut(first.document, value);
  assert.equal(repeat.id, first.id);
  assert.equal(repeat.existing, true);
  assert.deepEqual(repeat.document.shortcuts.find(item => item.id === first.id).categoryIds, ["work"]);
});

test("删除主页后默认归属有效分类，删除快捷方式后可重新添加", async () => {
  const { saveTabShortcut } = await api();
  let doc = applyOperation(createDefaultDocument(), { type: "delete-category", id: "home" });
  const first = saveTabShortcut(doc, { name: "网页", url: "https://example.com/" });
  assert.deepEqual(first.document.shortcuts.find(item => item.id === first.id).categoryIds, ["work"]);
  doc = applyOperation(first.document, { type: "delete", collection: "shortcuts", id: first.id });
  const result = saveTabShortcut(doc, { name: "重建", url: "https://example.com/" });
  assert.equal(result.existing, false);
  assert.notEqual(result.id, first.id);
});

test("空分类、失效分类及无效图片拒绝保存", async () => {
  const { saveTabShortcut } = await api();
  const doc = createDefaultDocument();
  const value = { name: "网页", url: "https://example.com/" };
  for (const categoryIds of [[], ["missing"], "home"])
    assert.throws(() => saveTabShortcut(doc, { ...value, categoryIds }), /分类/);
  assert.throws(() => saveTabShortcut(doc, { ...value, iconImage: "https://example.com/icon.png" }), /图标/);
});
