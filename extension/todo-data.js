export function createTodoLists() {
  return ["日常计划", "工作计划"].map((name, order) => ({
    id: order === 0 ? "daily" : "work-plan", name, order, updatedAt: 0, deleted: false,
  }));
}

export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function validateDueDate(value = "") {
  if (value === "") return value;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      value < "0001-01-01" || value > "9999-12-31") throw new Error("待办日期格式不正确");
  const date = new Date(value + "T12:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new Error("待办日期不存在");
  return value;
}

export function liveTodoLists(doc) {
  return doc.todoLists.filter(item => !item.deleted)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function normalizeTodoLists(doc) {
  if (!liveTodoLists(doc).length) {
    const updatedAt = Math.max(0, ...doc.todoLists.map(item => item.updatedAt)) + 1;
    doc.todoLists = doc.todoLists.filter(item => item.id !== "todo-recovered").concat({
      id: "todo-recovered", name: "恢复列表", order: 0, updatedAt, deleted: false,
    });
  }
  const lists = liveTodoLists(doc);
  const fallback = lists.find(item => item.id === "daily") ?? lists[0];
  for (const todo of doc.todos) {
    if (!todo.deleted && !lists.some(item => item.id === todo.listId)) todo.listId = fallback.id;
  }
}

export function queryTodos(doc, { view = "daily", query = "", today = localDate() } = {}) {
  const search = query.trim().toLocaleLowerCase();
  return doc.todos.filter(item => {
    if (item.deleted) return false;
    if (search) return item.text.toLocaleLowerCase().includes(search);
    if (view === "today") return Boolean(item.dueDate) && item.dueDate <= today;
    if (view === "planned") return Boolean(item.dueDate);
    return item.listId === view;
  }).sort((a, b) => Number(a.done) - Number(b.done) ||
    (a.dueDate || "9999-12-31").localeCompare(b.dueDate || "9999-12-31") ||
    b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

export function todoCounts(doc, today = localDate()) {
  const counts = Object.create(null);
  counts.today = 0;
  counts.planned = 0;
  for (const list of liveTodoLists(doc)) counts[list.id] = 0;
  for (const item of doc.todos.filter(item => !item.deleted && !item.done)) {
    counts[item.listId] = (counts[item.listId] || 0) + 1;
    if (item.dueDate) {
      counts.planned++;
      if (item.dueDate <= today) counts.today++;
    }
  }
  return counts;
}

export function applyTodoOperation(doc, operation, now) {
  const live = id => doc.todos.find(item => item.id === id && !item.deleted);
  const list = id => doc.todoLists.find(item => item.id === id && !item.deleted);
  switch (operation.type) {
    case "save-todo": {
      const value = operation.value;
      const existing = live(value.id);
      if (operation.editing && !existing) throw new Error("待办不存在或已删除");
      if (!operation.editing && doc.todos.some(item => item.id === value.id)) throw new Error("待办 ID 已存在");
      if (!list(value.listId)) throw new Error("待办列表不存在或已删除");
      doc.todos = doc.todos.filter(item => item.id !== value.id).concat({
        id: value.id, text: value.text, dueDate: validateDueDate(value.dueDate), listId: value.listId,
        done: existing?.done ?? false, updatedAt: now, deleted: false,
      });
      break;
    }
    case "set-todo-done": {
      const item = live(operation.id);
      if (!item) throw new Error("待办不存在或已删除");
      if (typeof operation.done !== "boolean") throw new Error("待办状态格式不正确");
      if (item.done !== operation.done) { item.done = operation.done; item.updatedAt = now; }
      break;
    }
    case "save-todo-list": {
      const value = operation.value;
      const existing = list(value.id);
      if (operation.editing && !existing) throw new Error("列表不存在或已删除");
      if (doc.todoLists.some(item => item.id === value.id && item.deleted)) throw new Error("列表已删除，请新建列表");
      doc.todoLists = doc.todoLists.filter(item => item.id !== value.id).concat({
        id: value.id, name: value.name,
        order: existing?.order ?? Math.max(-1, ...liveTodoLists(doc).map(item => item.order)) + 1,
        updatedAt: now, deleted: false,
      });
      break;
    }
    case "delete-todo-list": {
      if (!list(operation.id)) throw new Error("列表不存在或已删除");
      const remaining = liveTodoLists(doc).filter(item => item.id !== operation.id);
      if (!remaining.length) throw new Error("最后一个待办列表不能删除");
      const fallback = remaining.find(item => item.id === "daily") ?? remaining[0];
      for (const item of doc.todos.filter(item => !item.deleted && item.listId === operation.id)) {
        item.listId = fallback.id; item.updatedAt = now;
      }
      doc.todoLists = doc.todoLists.filter(item => item.id !== operation.id)
        .concat({ id: operation.id, updatedAt: now, deleted: true });
      break;
    }
    case "clear-completed-todos": {
      if (!Array.isArray(operation.ids) || operation.ids.length > 5000 ||
          operation.ids.some(id => typeof id !== "string")) throw new Error("待办清理范围格式不正确");
      const ids = new Set(operation.ids);
      doc.todos = doc.todos.map(item => !item.deleted && item.done && ids.has(item.id)
        ? { id: item.id, updatedAt: now, deleted: true } : item);
      break;
    }
  }
}
