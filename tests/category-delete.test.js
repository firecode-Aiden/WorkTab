import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultDocument, applyOperation, mergeDocuments } from "../extension/model.js";

test("删除分类将网站、分组和组件移到主页，保留内容及固定状态", () => {
  const doc = createDefaultDocument();
  doc.folders = [{ id: "group", name: "常用", categoryId: "work", order: 2, pinned: true, deleted: false, updatedAt: 0 }];
  const link = doc.shortcuts.find(s => s.categoryId === "work");
  link.folderId = "group";
  link.pinned = true;
  doc.widgets[0].categoryId = "work";
  doc.widgets[0].updatedAt = 1;
  const updated = applyOperation(doc, { type: "delete-category", id: "work" });
  assert.equal(updated.categories.find(c => c.id === "work").deleted, true);
  for (const key of ["shortcuts", "widgets", "folders"]) {
    assert.equal(updated[key].some(item => !item.deleted && item.categoryId === "work"), false);
    assert.equal(updated[key].length, doc[key].length);
  }
  const moved = updated.shortcuts.find(s => s.id === link.id);
  assert.equal(moved.folderId, "group");
  assert.equal(moved.pinned, true);
  assert.equal(moved.url, link.url);
  assert.equal(updated.folders[0].categoryId, "home");
  const merged = mergeDocuments(doc, updated);
  assert.equal(merged.categories.find(c => c.id === "work").deleted, true);
  assert.equal(merged.shortcuts.find(s => s.id === link.id).categoryId, "home");
});

test("缺失或已删除分类不能重复删除", () => {
  const doc = createDefaultDocument();
  assert.throws(() => applyOperation(doc, { type: "delete-category", id: "unknown" }), /分类/);
  const updated = applyOperation(doc, { type: "delete-category", id: "work" });
  assert.throws(() => applyOperation(updated, { type: "delete-category", id: "work" }), /分类/);
});
