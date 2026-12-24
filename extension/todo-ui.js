import { $, el, icon, toast } from "./ui.js";
import { liveTodoLists, localDate, queryTodos, todoCounts } from "./todo-data.js";

function listSymbol(target = false) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 40 40");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  if (target) {
    for (const r of [15, 9, 3]) {
      const circle = document.createElementNS(ns, "circle");
      circle.setAttribute("cx", "19"); circle.setAttribute("cy", "21"); circle.setAttribute("r", String(r));
      svg.append(circle);
    }
    const arrow = document.createElementNS(ns, "path");
    arrow.setAttribute("d", "M19 21 35 5 M29 5h6v6");
    svg.append(arrow);
  } else {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M5 8l2 2 3-4 M16 8h17 M5 20l2 2 3-4 M16 20h17 M5 32l2 2 3-4 M16 32h17");
    svg.append(path);
  }
  return svg;
}

export class TodoUI {
  constructor(getDocument, mutate, openDialog, confirmAction) {
    this.getDocument = getDocument;
    this.mutate = mutate;
    this.openDialog = openDialog;
    this.confirmAction = confirmAction;
    this.view = "daily";
    this.showCompleted = false;
    this.busy = false;
    $("#todo-search-icon").append(icon("search"));
    $("#todo-add-icon").append(icon("edit"));
    for (const node of document.querySelectorAll("[data-todo-symbol]"))
      node.append(listSymbol(node.dataset.todoSymbol === "planned"));
    $("#todo-close").addEventListener("click", () => $("#todo-dialog").close());
    $("#todo-expand").addEventListener("click", () => {
      const expanded = $("#todo-dialog").classList.toggle("expanded");
      $("#todo-expand").setAttribute("aria-pressed", String(expanded));
      $("#todo-expand").setAttribute("aria-label", expanded ? "还原待办窗口" : "放大待办窗口");
    });
    $("#todo-search").addEventListener("input", () => this.render());
    $("#todo-search").addEventListener("search", () => this.render());
    $("#todo-toggle-completed").addEventListener("click", () => {
      this.showCompleted = !this.showCompleted;
      this.render();
    });
    $("#todo-dialog").addEventListener("click", event => {
      const view = event.target.closest("[data-todo-view]");
      if (view) {
        this.view = view.dataset.todoView;
        $("#todo-search").value = "";
        $("#todo-error").textContent = "";
        $("#todo-due").value = ["today", "planned"].includes(this.view) ? localDate() : "";
        this.render();
        return;
      }
      const button = event.target.closest("[data-todo-action]");
      if (!button) return;
      if (button.dataset.todoAction === "edit-list") this.editList(button.dataset.id);
      if (button.dataset.todoAction === "edit") this.editTodo(button.dataset.id);
      if (button.dataset.todoAction === "delete") this.perform(button, () => this.mutate({ type: "delete", collection: "todos", id: button.dataset.id }));
    });
    $("#todo-list").addEventListener("change", event => {
      if (!event.target.dataset.todoId) return;
      const input = event.target;
      this.perform(input, () => this.mutate({ type: "set-todo-done", id: input.dataset.todoId, done: input.checked }));
    });
    $("#todo-add-list").addEventListener("click", () => this.editList());
    $("#todo-clear-completed").addEventListener("click", () => this.perform($("#todo-clear-completed"), async () => {
      const ids = this.items().filter(item => item.done).map(item => item.id);
      if (!ids.length) return;
      if (await this.confirmAction(`清理 ${ids.length} 项已完成事项？`, "只清理当前视图或搜索结果中的已完成事项，其他待办保留。开启同步后，清理结果也会同步。"))
        await this.mutate({ type: "clear-completed-todos", ids });
    }));
    this.bindForm("#todo-form", async form => {
      const doc = this.getDocument();
      const listId = liveTodoLists(doc).some(item => item.id === this.view) ? this.view : liveTodoLists(doc)[0].id;
      const text = form.elements.text.value.trim();
      const dueDate = form.elements.dueDate.value;
      await this.mutate({ type: "save-todo", value: { id: crypto.randomUUID(), text, dueDate, listId } });
      form.elements.text.value = "";
      if ($("#todo-search").value) { $("#todo-search").value = ""; this.view = listId; }
      this.render();
      $("#todo-input").focus();
    }, $("#todo-error"));
    this.bindForm("#todo-edit-form", async form => {
      const value = Object.fromEntries(new FormData(form));
      value.text = value.text.trim();
      await this.mutate({ type: "save-todo", value, editing: true });
      $("#todo-edit-dialog").close();
    });
    this.bindForm("#todo-list-form", async form => {
      const id = form.elements.id.value;
      await this.mutate({ type: "save-todo-list", value: { id, name: form.elements.name.value.trim() }, editing: form.dataset.editing === "true" });
      this.view = id;
      $("#todo-search").value = "";
      this.render();
      $("#todo-list-dialog").close();
    });
    $("#todo-delete-list").addEventListener("click", () => this.perform($("#todo-delete-list"), async () => {
      const id = $("#todo-list-form").elements.id.value;
      const doc = this.getDocument();
      const item = liveTodoLists(doc).find(item => item.id === id);
      const remaining = liveTodoLists(doc).filter(item => item.id !== id);
      const target = remaining.find(item => item.id === "daily") ?? remaining[0];
      if (!item) throw new Error("列表已删除");
      if (!target) throw new Error("最后一个待办列表不能删除");
      if (!(await this.confirmAction(`删除「${item.name}」列表？`, `其中的事项会转入「${target.name}」，内容和完成状态保留。`))) return;
      await this.mutate({ type: "delete-todo-list", id });
      $("#todo-list-dialog").close();
    }, $("#todo-list-form .form-error")));
  }

  bindForm(selector, action, errorNode = $(selector + " .form-error")) {
    $(selector).addEventListener("submit", event => {
      event.preventDefault();
      this.perform($(selector + ' [type="submit"]'), () => action(event.currentTarget), errorNode);
    });
  }

  async perform(button, action, errorNode = $("#todo-error")) {
    if (this.busy) { this.render(); return; }
    this.busy = true;
    button.disabled = true;
    errorNode.textContent = "";
    try { await action(); }
    catch (error) { errorNode.textContent = error.message; }
    finally {
      this.busy = false;
      button.disabled = false;
      this.render();
    }
  }

  items() {
    return queryTodos(this.getDocument(), { view: this.view, query: $("#todo-search").value });
  }

  open() {
    this.render();
    this.openDialog("#todo-dialog");
  }

  render() {
    const doc = this.getDocument();
    if (!doc) return;
    const lists = liveTodoLists(doc);
    if (!["today", "planned"].includes(this.view) && !lists.some(item => item.id === this.view)) this.view = lists[0].id;
    const search = $("#todo-search").value.trim();
    let title = lists.find(item => item.id === this.view)?.name;
    if (this.view === "today") title = "今天";
    if (this.view === "planned") title = "计划";
    if (search) title = "搜索结果";
    $("#todo-view-title").textContent = title;
    const counts = todoCounts(doc);
    for (const view of ["today", "planned"]) {
      $("#todo-count-" + view).textContent = counts[view];
      $(`[data-todo-view="${view}"]`).setAttribute("aria-current", !search && this.view === view ? "page" : "false");
    }
    $("#todo-lists").replaceChildren(...lists.map(item => {
      const row = el("div", "todo-nav-row" + (!search && this.view === item.id ? " active" : ""));
      const button = el("button", "todo-nav-button");
      button.type = "button";
      button.dataset.todoView = item.id;
      button.setAttribute("aria-current", !search && this.view === item.id ? "page" : "false");
      const symbol = el("span", "todo-list-symbol");
      symbol.setAttribute("aria-hidden", "true");
      symbol.append(listSymbol());
      const name = el("span", "todo-nav-name", item.name);
      name.title = item.name;
      button.append(symbol, name, el("span", "todo-nav-count", counts[item.id]));
      const edit = el("button", "todo-manage-list");
      edit.type = "button"; edit.dataset.todoAction = "edit-list"; edit.dataset.id = item.id;
      edit.setAttribute("aria-label", `管理列表 ${item.name}`);
      edit.append(icon("edit"));
      row.append(button, edit);
      return row;
    }));
    const items = this.items();
    const completed = items.filter(item => item.done).length;
    $("#todo-completed-count").textContent = `${completed} 已完成`;
    $("#todo-clear-completed").disabled = this.busy || !completed;
    $("#todo-toggle-completed").textContent = this.showCompleted ? "隐藏" : "显示";
    $("#todo-toggle-completed").setAttribute("aria-pressed", String(this.showCompleted));
    const visible = items.filter(item => this.showCompleted || !item.done);
    const nodes = visible.map(item => this.row(item, lists));
    if (!visible.length && search) nodes.push(el("p", "todo-empty", "没有找到匹配的待办"));
    $("#todo-list").replaceChildren(...nodes);
    $("#todo-due").required = ["today", "planned"].includes(this.view) && !search;
    $("#todo-submit").disabled = this.busy;
  }

  row(item, lists) {
    const row = el("div", "todo-task-row" + (item.done ? " done" : ""));
    const check = el("input");
    check.type = "checkbox"; check.checked = item.done; check.dataset.todoId = item.id;
    check.disabled = this.busy; check.setAttribute("aria-label", `完成 ${item.text}`);
    const copy = el("button", "todo-task-copy");
    copy.type = "button"; copy.dataset.todoAction = "edit"; copy.dataset.id = item.id;
    copy.setAttribute("aria-label", `编辑 ${item.text}`);
    copy.append(el("span", "todo-task-text", item.text));
    const meta = [];
    if (["today", "planned"].includes(this.view) || $("#todo-search").value.trim())
      meta.push(lists.find(list => list.id === item.listId)?.name);
    if (item.dueDate) meta.push(item.dueDate);
    if (meta.length) copy.append(el("span", "todo-task-meta" + (!item.done && item.dueDate && item.dueDate < localDate() ? " overdue" : ""), meta.filter(Boolean).join(" · ")));
    const remove = el("button", "todo-task-delete");
    remove.type = "button"; remove.dataset.todoAction = "delete"; remove.dataset.id = item.id;
    remove.setAttribute("aria-label", `删除 ${item.text}`); remove.append(icon("trash"));
    row.append(check, copy, remove);
    return row;
  }

  editList(id) {
    if (this.busy) return;
    const item = liveTodoLists(this.getDocument()).find(item => item.id === id);
    if (id && !item) { toast("列表已删除"); return; }
    const form = $("#todo-list-form");
    form.reset();
    form.dataset.editing = String(Boolean(item));
    form.elements.id.value = item?.id ?? crypto.randomUUID();
    form.elements.name.value = item?.name ?? "";
    $("#todo-list-dialog-title").textContent = item ? "管理列表" : "新增列表";
    $("#todo-delete-list").hidden = !item;
    $("#todo-delete-list").disabled = liveTodoLists(this.getDocument()).length <= 1;
    this.openDialog("#todo-list-dialog");
    form.elements.name.focus();
  }

  editTodo(id) {
    if (this.busy) return;
    const doc = this.getDocument();
    const item = doc.todos.find(item => item.id === id && !item.deleted);
    if (!item) { toast("待办已删除"); return; }
    const form = $("#todo-edit-form");
    form.reset();
    form.elements.listId.replaceChildren(...liveTodoLists(doc).map(list => {
      const option = el("option", "", list.name); option.value = list.id; return option;
    }));
    for (const key of ["id", "text", "listId", "dueDate"]) form.elements[key].value = item[key];
    this.openDialog("#todo-edit-dialog");
    form.elements.text.focus();
  }
}
