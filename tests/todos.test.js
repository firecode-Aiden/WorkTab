import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultDocument, validateDocument, applyOperation, mergeDocuments } from "../extension/model.js";

function save(doc, id, extra = {}) {
  return applyOperation(doc, { type: "save-todo", value: { id, text: id, listId: "daily", dueDate: "", ...extra } });
}

test("旧待办迁移到日常计划，默认列表保持稳定 ID 和旧完成状态", () => {
  const old = createDefaultDocument();
  delete old.todoLists;
  old.todos = [{ id: "old", text: "旧待办", done: true, updatedAt: 2, deleted: false }];
  const doc = validateDocument(old);
  assert.deepEqual(doc.todoLists.map(item => item.id).sort(), ["daily", "work-plan"]);
  assert.equal(doc.todos[0].listId, "daily");
  assert.equal(doc.todos[0].dueDate, "");
  assert.equal(doc.todos[0].done, true);
  assert.deepEqual(validateDocument(doc), doc);
});

test("保存日期与多列表归属，拒绝无效日期及不存在列表", () => {
  const doc = save(createDefaultDocument(), "任务", { listId: "work-plan", dueDate: "2028-02-29" });
  assert.equal(doc.todos[0].dueDate, "2028-02-29");
  assert.equal(doc.todos[0].listId, "work-plan");
  for (const dueDate of ["2026-02-29", "2026-13-01", "2026-1-2", "text", null])
    assert.throws(() => save(doc, "bad", { dueDate }), /日期/);
  assert.throws(() => save(doc, "bad", { listId: "missing" }), /列表/);
});

test("视图统计未完成项，今天包含逾期，计划只包含有日期，搜索跨列表", async () => {
  const { queryTodos, todoCounts } = await import("../extension/todo-data.js");
  let doc = createDefaultDocument();
  for (const [id, dueDate, listId] of [["昨日", "2026-10-12", "daily"], ["今日", "2026-10-13", "work-plan"], ["明日", "2026-10-14", "work-plan"], ["无日期", "", "daily"]])
    doc = save(doc, id, { dueDate, listId });
  doc = applyOperation(doc, { type: "set-todo-done", id: "今日", done: true });
  assert.deepEqual(queryTodos(doc, { view: "today", today: "2026-10-13" }).map(item => item.id).sort(), ["今日", "昨日"].sort());
  assert.equal(queryTodos(doc, { view: "planned" }).length, 3);
  assert.equal(queryTodos(doc, { view: "daily", query: "明日" })[0].id, "明日");
  const counts = todoCounts(doc, "2026-10-13");
  assert.equal(counts.today, 1);
  assert.equal(counts.planned, 2);
  assert.equal(counts.daily, 2);
  assert.equal(counts["work-plan"], 1);
});

test("改名列表与删除列表保留事项，最后一个列表不可删除", () => {
  let doc = save(createDefaultDocument(), "任务", { listId: "work-plan" });
  doc = applyOperation(doc, { type: "save-todo-list", value: { id: "work-plan", name: "工作安排" } });
  assert.equal(doc.todoLists.find(item => item.id === "work-plan").name, "工作安排");
  doc = applyOperation(doc, { type: "delete-todo-list", id: "work-plan" });
  assert.equal(doc.todos[0].listId, "daily");
  assert.equal(doc.todos[0].text, "任务");
  assert.throws(() => applyOperation(doc, { type: "delete-todo-list", id: "daily" }), /最后/);
});

test("完成状态修改不覆盖最新内容，过期编辑和完成操作不能复活删除事项", () => {
  let doc = save(createDefaultDocument(), "item");
  doc = applyOperation(doc, { type: "save-todo", value: { id: "item", text: "最新名称", listId: "work-plan", dueDate: "2026-10-14" }, editing: true });
  doc = applyOperation(doc, { type: "set-todo-done", id: "item", done: true });
  assert.equal(doc.todos[0].text, "最新名称");
  assert.equal(doc.todos[0].listId, "work-plan");
  doc = applyOperation(doc, { type: "delete", collection: "todos", id: "item" });
  assert.throws(() => applyOperation(doc, { type: "save-todo", value: { id: "item", text: "旧名称", listId: "daily", dueDate: "" }, editing: true }), /不存在|删除/);
  assert.throws(() => applyOperation(doc, { type: "set-todo-done", id: "item", done: false }), /不存在|删除/);
});

test("清理只删除指定且仍已完成的事项，新增完成项和改回未完成项保留", () => {
  let doc = createDefaultDocument();
  for (const id of ["a", "b", "c"]) {
    doc = save(doc, id);
    doc = applyOperation(doc, { type: "set-todo-done", id, done: true });
  }
  doc = applyOperation(doc, { type: "set-todo-done", id: "b", done: false });
  doc = applyOperation(doc, { type: "clear-completed-todos", ids: ["a", "b"] });
  assert.equal(doc.todos.find(item => item.id === "a").deleted, true);
  assert.equal(doc.todos.find(item => item.id === "b").deleted, false);
  assert.equal(doc.todos.find(item => item.id === "c").deleted, false);
});

test("列表与日期参与同步，两端并发删除列表仍有有效归属", () => {
  const doc = save(createDefaultDocument(), "item", { dueDate: "2026-10-13" });
  const a = applyOperation(doc, { type: "delete-todo-list", id: "daily" });
  const b = applyOperation(doc, { type: "delete-todo-list", id: "work-plan" });
  const merged = mergeDocuments(a, b);
  const live = merged.todoLists.filter(item => !item.deleted);
  assert.equal(live.length, 1);
  assert.equal(live[0].name, "恢复列表");
  assert.equal(merged.todos[0].listId, live[0].id);
  assert.equal(merged.todos[0].dueDate, "2026-10-13");
  assert.deepEqual(mergeDocuments(b, a), merged);
});

test("列表上限为 200 个用户记录，恢复列表预留后可以稳定再次读取", () => {
  const doc = createDefaultDocument();
  doc.todoLists = Array.from({ length: 200 }, (_, index) => ({ id: `list-${index}`, name: '列表', order: index, updatedAt: 1, deleted: true }));
  const recovered = validateDocument(doc);
  assert.equal(recovered.todoLists.length, 201);
  assert.deepEqual(validateDocument(recovered), recovered);
  doc.todoLists.push({ id: 'extra', name: '超限', order: 201, updatedAt: 1, deleted: false });
  assert.throws(() => validateDocument(doc), /数量|200/);
});
