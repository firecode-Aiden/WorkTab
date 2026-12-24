import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultDocument, validateDocument, applyOperation, mergeDocuments } from "../extension/model.js";
import { orderedItems } from "../extension/workspace-data.js";

function seed() {
  const doc = createDefaultDocument();
  doc.shortcuts = doc.shortcuts.slice(0, 3);
  doc.shortcuts[0].pinned = true;
  doc.shortcuts[0].iconType = "upload";
  doc.shortcuts[0].iconImage = "data:image/png;base64,iVBORw0KGgo=";
  return doc;
}
function group(doc, extra = {}) {
  return applyOperation(doc, { type: "save-folder", value: {
    id: "f1", name: "AI 对话", categoryId: "home", pinned: false,
    memberIds: doc.shortcuts.slice(0, 2).map((item) => item.id), ...extra,
  } });
}

test("旧数据补齐空分组和网站归属，不改变网站内容", () => {
  const doc = seed();
  delete doc.folders;
  doc.shortcuts.forEach((item) => delete item.folderId);
  const migrated = validateDocument(doc);
  assert.deepEqual(migrated.folders, []);
  assert.ok(migrated.shortcuts.every((item) => item.folderId === ""));
  assert.equal(migrated.shortcuts.find((item) => item.id === doc.shortcuts[0].id).iconImage, doc.shortcuts[0].iconImage);
});
test("原子创建分组，网格隐藏成员，固定状态与网站图片保留", () => {
  const doc = seed();
  const next = group(doc);
  assert.equal(next.folders[0].name, "AI 对话");
  const member = next.shortcuts.find((item) => item.id === doc.shortcuts[0].id);
  assert.equal(member.folderId, "f1");
  assert.equal(member.pinned, true);
  assert.equal(member.iconImage, doc.shortcuts[0].iconImage);
  assert.equal(orderedItems(next).filter((item) => item.collection === "folders").length, 1);
  assert.equal(orderedItems(next).filter((item) => item.collection === "shortcuts").length, 1);
  assert.equal(orderedItems(next, "work").some((item) => item.collection === "folders"), false);
});
test("加入、排序、移出及移动分组分类在最新记录上保留网站字段", () => {
  const doc = seed();
  const thirdId = doc.shortcuts[2].id;
  let next = group(doc);
  next = applyOperation(next, { type: "set-folder", id: thirdId, folderId: "f1" });
  next = applyOperation(next, { type: "move-item", collection: "folders", id: "f1", categoryId: "tools" });
  next = applyOperation(next, { type: "move-item", collection: "shortcuts", id: thirdId,
    target: { collection: "shortcuts", id: doc.shortcuts[0].id } });
  assert.ok(next.shortcuts.find((item) => item.id === thirdId).order < next.shortcuts.find((item) => item.id === doc.shortcuts[0].id).order);
  next = applyOperation(next, { type: "set-folder", id: thirdId, folderId: "" });
  assert.equal(next.shortcuts.find((item) => item.id === thirdId).categoryId, "tools");
  assert.equal(next.shortcuts.find((item) => item.id === thirdId).folderId, "");
  assert.ok(orderedItems(next, "tools").some((item) => item.id === thirdId));
});
test("重命名与成员调整不丢网站，解散后原网站及图标继续保留", () => {
  const doc = seed();
  let next = group(doc);
  next = group(next, { name: "常用 AI", memberIds: [doc.shortcuts[0].id], categoryId: "tools" });
  assert.equal(next.shortcuts.find((item) => item.id === doc.shortcuts[1].id).folderId, "");
  assert.equal(next.shortcuts.find((item) => item.id === doc.shortcuts[1].id).categoryId, "tools");
  next = applyOperation(next, { type: "dissolve-folder", id: "f1" });
  assert.equal(next.folders[0].deleted, true);
  assert.ok(next.shortcuts.every((item) => !item.deleted && !item.folderId));
  assert.equal(next.shortcuts.find((item) => item.id === doc.shortcuts[0].id).pinned, true);
  assert.equal(mergeDocuments(group(doc), next).folders[0].deleted, true);
});
test("同步遇到已删除或缺失的分组时成员仍可见，拒绝非法成员与分类", () => {
  const doc = seed();
  let next = group(doc);
  next.folders = [{ id: "f1", deleted: true, updatedAt: Date.now() }];
  assert.equal(orderedItems(validateDocument(next)).filter((item) => item.collection === "shortcuts").length, 3);
  assert.throws(() => group(doc, { memberIds: ["missing"] }), /不存在|成员/);
  assert.throws(() => group(doc, { categoryId: "missing" }), /分类/);
  assert.throws(() => group(doc, { memberIds: [doc.shortcuts[0].id, doc.shortcuts[0].id] }), /重复/);
});

test("新增分组和移出的成员排在末尾组件之后", () => {
  const doc = seed();
  doc.widgets[0].order = 90;
  let next = group(doc);
  assert.ok(next.folders[0].order > 90);
  next = applyOperation(next, { type: "set-folder", id: doc.shortcuts[0].id, folderId: "" });
  assert.ok(next.shortcuts.find((item) => item.id === doc.shortcuts[0].id).order > next.folders[0].order);
});

test("过期编辑不能复活另一设备解散的分组", () => {
  const doc = seed();
  const next = applyOperation(group(doc), { type: "dissolve-folder", id: "f1" });
  assert.throws(() => group(next), /不存在|删除|解散/);
});
