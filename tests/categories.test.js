import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultDocument, validateDocument, applyOperation, mergeDocuments } from "../extension/model.js";
import { orderedItems } from "../extension/workspace-data.js";

function fixture() {
  const doc = createDefaultDocument();
  doc.shortcuts = [{ ...doc.shortcuts[0], id: "multi", categoryId: "work", categoryIds: ["work"], folderId: "" }];
  return doc;
}

test("主页是普通分类，工作网站不自动出现在主页", () => {
  const doc = fixture();
  assert.ok(doc.categories.some(item => item.id === "home" && !item.deleted));
  assert.equal(orderedItems(doc, "home").some(item => item.id === "multi"), false);
  assert.equal(orderedItems(doc, "work").some(item => item.id === "multi"), true);
});

test("同一快捷方式同时属于主页和多个分类，增加归属不创建副本", () => {
  let doc = fixture();
  for (const categoryId of ["home", "tools", "tools"])
    doc = applyOperation(doc, { type: "add-category-membership", id: "multi", categoryId });
  assert.equal(doc.shortcuts.length, 1);
  assert.deepEqual(doc.shortcuts[0].categoryIds, ["home", "tools", "work"]);
  for (const category of ["home", "work", "tools"]) assert.equal(orderedItems(doc, category).filter(item => item.id === "multi").length, 1);
  const merged = mergeDocuments(fixture(), doc);
  assert.deepEqual(merged.shortcuts[0].categoryIds, doc.shortcuts[0].categoryIds);
});

test("分类删除只移除一项归属，单归属网站转移到其他分类，主页可删除", () => {
  let doc = fixture();
  doc = applyOperation(doc, { type: "add-category-membership", id: "multi", categoryId: "tools" });
  doc = applyOperation(doc, { type: "delete-category", id: "work" });
  assert.deepEqual(doc.shortcuts[0].categoryIds, ["tools"]);
  doc = applyOperation(doc, { type: "delete-category", id: "home" });
  assert.equal(doc.categories.find(item => item.id === "home").deleted, true);
  assert.ok(doc.widgets.every(item => item.categoryId !== "home"));
  assert.equal(validateDocument(doc).categories.find(item => item.id === "home").deleted, true);
});

test("旧数据补齐主页记录和单分类数组，最后一个分类不能删除", () => {
  const doc = fixture();
  doc.categories = doc.categories.filter(item => item.id !== "home");
  delete doc.shortcuts[0].categoryIds;
  const migrated = validateDocument(doc);
  assert.deepEqual(migrated.shortcuts[0].categoryIds, ["work"]);
  assert.equal(orderedItems(migrated, "home").some(item => item.id === "multi"), false);
  let current = migrated;
  for (const item of current.categories.filter(item => !item.deleted && item.id !== "home"))
    current = applyOperation(current, { type: "delete-category", id: item.id });
  assert.throws(() => applyOperation(current, { type: "delete-category", id: "home" }), /最后/);
});

test("无分类和异常分类数组拒绝保存", () => {
  const doc = fixture();
  for (const categoryIds of [[], "work", [null], Array(201).fill("work")]) {
    doc.shortcuts[0].categoryIds = categoryIds;
    assert.throws(() => validateDocument(doc), /分类/);
  }
});

test("分组只在所属分类收纳网站，网站仍能出现在其他已选分类", () => {
  let doc = fixture();
  doc = applyOperation(doc, { type: "add-category-membership", id: "multi", categoryId: "home" });
  doc = applyOperation(doc, { type: "save-folder", value: { id: "group", name: "分组", categoryId: "work", memberIds: ["multi"], pinned: false } });
  assert.equal(orderedItems(doc, "work").some(item => item.id === "multi"), false);
  assert.equal(orderedItems(doc, "home").some(item => item.id === "multi"), true);
  assert.equal(orderedItems(doc, "work").some(item => item.id === "group"), true);
});

test("两台设备并发删除不同的最后两个分类时仍保留可用归属", () => {
  const doc = fixture();
  doc.categories = doc.categories.filter(item => ["home", "work"].includes(item.id));
  const a = applyOperation(doc, { type: "delete-category", id: "home" });
  const b = applyOperation(doc, { type: "delete-category", id: "work" });
  const merged = mergeDocuments(a, b);
  const categories = merged.categories.filter(item => !item.deleted);
  assert.equal(categories.length, 1);
  assert.ok(merged.shortcuts[0].categoryIds.includes(categories[0].id));
  assert.ok(merged.widgets.every(item => item.categoryId === categories[0].id));
  assert.deepEqual(mergeDocuments(b, a), merged);
});

test("删除分组所属分类时成员保留其他分类并归属迁移后的分组分类", () => {
  let doc = fixture();
  doc = applyOperation(doc, { type: "add-category-membership", id: "multi", categoryId: "tools" });
  doc = applyOperation(doc, { type: "save-folder", value: { id: "group", name: "分组", categoryId: "work", memberIds: ["multi"], pinned: false } });
  doc = applyOperation(doc, { type: "delete-category", id: "work" });
  assert.equal(doc.folders[0].categoryId, "home");
  assert.deepEqual(doc.shortcuts[0].categoryIds, ["home", "tools"]);
  assert.equal(doc.shortcuts[0].folderId, "group");
});

test("分类数量达到原上限时恢复记录可以再次读取且不增长", () => {
  const doc = fixture();
  doc.categories = Array.from({ length: 200 }, (_, i) => ({ id: i === 0 ? "home" : i === 1 ? "work" : "category-" + i, updatedAt: 1, deleted: true }));
  const normalized = validateDocument(doc);
  assert.ok(normalized.categories.some(item => !item.deleted));
  assert.deepEqual(validateDocument(normalized), normalized);
});
