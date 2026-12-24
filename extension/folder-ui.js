import { $, el, brand, shortcut, toast } from "./ui.js";
import { activeFolder, folderMembers } from "./folder-data.js";

export class FolderUI {
  constructor(getDocument, getCategory, mutate, openDialog, confirmAction) {
    this.getDocument = getDocument;
    this.getCategory = getCategory;
    this.mutate = mutate;
    this.openDialog = openDialog;
    this.confirmAction = confirmAction;
    $("#folder-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('[type="submit"]');
      const error = form.querySelector(".form-error");
      error.textContent = "";
      button.disabled = true;
      try {
        await this.mutate({ type: "save-folder", value: {
          id: form.elements.id.value, name: form.elements.name.value.trim(),
          categoryId: form.elements.categoryId.value, pinned: form.elements.pinned.checked,
          memberIds: [...form.querySelectorAll('[name="memberId"]:checked')].map((input) => input.value),
        } });
        $("#folder-edit-dialog").close();
        toast("分组已保存");
      } catch (issue) { error.textContent = issue.message; }
      finally { button.disabled = false; }
    });
    $("#folder-search").addEventListener("input", (event) => {
      const query = event.target.value.trim().toLocaleLowerCase();
      for (const row of $("#folder-members").children)
        row.hidden = !row.textContent.toLocaleLowerCase().includes(query);
    });
    $("#dissolve-folder").addEventListener("click", async () => {
      try {
        if (!await this.confirmAction("解散这个分组？", "组内网站会回到网格，网站图标和 Dock 固定状态保留。")) return;
        await this.mutate({ type: "dissolve-folder", id: $("#folder-form").elements.id.value });
        $("#folder-edit-dialog").close();
        toast("分组已解散，网站已回到网格");
      } catch (error) { $("#folder-form .form-error").textContent = error.message; }
    });
  }

  edit(id) {
    const doc = this.getDocument();
    const folder = activeFolder(doc, id);
    const form = $("#folder-form");
    form.reset();
    form.elements.id.value = folder?.id ?? crypto.randomUUID();
    form.elements.name.value = folder?.name ?? "";
    form.elements.pinned.checked = folder?.pinned ?? false;
    const categories = doc.categories.filter((item) => !item.deleted);
    const categoryId = folder?.categoryId ?? this.getCategory();
    if (!categories.some((item) => item.id === categoryId)) categories.push({ id: categoryId, name: "未分类" });
    form.elements.categoryId.replaceChildren(...categories.map((item) => {
      const option = el("option", "", item.name);
      option.value = item.id;
      return option;
    }));
    form.elements.categoryId.value = categoryId;
    $("#folder-editor-title").textContent = folder ? "管理分组" : "新建分组";
    $("#dissolve-folder").hidden = !folder;
    $("#folder-search").value = "";
    $("#folder-members").replaceChildren(...doc.shortcuts.filter((item) => !item.deleted).map((item) => {
      const row = el("label", "folder-member-option");
      const input = el("input");
      input.type = "checkbox";
      input.name = "memberId";
      input.value = item.id;
      input.checked = Boolean(folder && item.folderId === folder.id);
      const previous = activeFolder(doc, item.folderId);
      const label = el("span", "", item.name);
      if (previous && previous.id !== id) label.append(el("small", "", ` 当前位于 ${previous.name}`));
      row.append(input, brand(item), label);
      return row;
    }));
    this.openDialog("#folder-edit-dialog");
    form.elements.name.focus();
  }

  open(id) {
    if (!activeFolder(this.getDocument(), id)) return;
    $("#folder-view-dialog").dataset.folderId = id;
    this.renderContent();
    this.openDialog("#folder-view-dialog");
  }

  renderContent() {
    const dialog = $("#folder-view-dialog");
    const doc = this.getDocument();
    const folder = activeFolder(doc, dialog.dataset.folderId);
    if (!folder) { dialog.close(); return; }
    $("#folder-view-title").textContent = folder.name;
    $("#folder-view-edit").dataset.id = folder.id;
    $("#folder-add-shortcut").dataset.folderId = folder.id;
    const members = folderMembers(doc, folder.id);
    $("#folder-view-count").textContent = `${members.length} 个网站`;
    const content = $("#folder-content");
    content.dataset.folderId = folder.id;
    content.replaceChildren(...members.map((item) => {
      const tile = shortcut(item, doc.settings, true);
      const leave = el("button", "folder-leave", "移出分组");
      leave.dataset.action = "leave-folder";
      leave.dataset.id = item.id;
      tile.append(leave);
      return tile;
    }));
    if (!members.length) content.append(el("p", "folder-empty", "这里还没有网站，点击管理分组添加，或把网站拖入分组。"));
  }

  render() {
    if ($("#folder-view-dialog").open) this.renderContent();
  }

  async action(button) {
    switch (button.dataset.action) {
      case "add-folder": this.edit(); break;
      case "edit-folder": this.edit(button.dataset.id); break;
      case "open-folder": this.open(button.dataset.id); break;
      case "leave-folder":
        await this.mutate({ type: "set-folder", id: button.dataset.id, folderId: "" });
        toast("网站已移出分组");
        break;
      default: return false;
    }
    return true;
  }
}
