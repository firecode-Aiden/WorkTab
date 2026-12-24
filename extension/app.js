import { safeUrl, searchTarget, validateDocument } from "./model.js";
import { normalizeConfig, permissionOrigin } from "./webdav.js";
import { IconPicker } from "./icon-picker.js";
import { DockDrag } from "./dock-drag.js";
import { FolderUI } from "./folder-ui.js";
import { WeatherUI } from "./weather-ui.js";
import { TodoUI } from "./todo-ui.js";
import { WallpaperUI } from "./wallpaper-ui.js";
import { TranslationSettings } from "./translation-settings.js";
import { compressImage } from "./background-image.js";
import { memberships, fallbackCategory } from "./category-data.js";
import { activeFolder } from "./folder-data.js";
import {
  WIDGETS,
  createDefaultWidgets,
  orderedItems,
} from "./workspace-data.js";
import {
  $,
  el,
  icon,
  wallpaper,
  renderNavigation,
  renderLinks,
  renderCalendar,
  renderTodos,
  renderSync,
  toast,
  previewWidget,
} from "./ui.js";

let state;
let activeCategory = "home";
let editing = false;
let calendarMonth = new Date(
  new Date().getFullYear(),
  new Date().getMonth(),
  1,
);
let pendingBackground = "";
let pendingBackgroundAttribution = null;

async function request(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok)
    throw new Error(response?.error || "后台暂时不可用，请重新打开新标签页");
  return response.data;
}

const shortcutIcons = new IconPicker($("#shortcut-form"), request);
const weatherUI = new WeatherUI(request);
const translationSettings = new TranslationSettings($("#translation-form"), request);
const todoUI = new TodoUI(() => state?.document, mutate, openDialog, confirmAction);
const wallpaperUI = new WallpaperUI(() => state?.document, mutate);
const folderUI = new FolderUI(() => state.document, () => activeCategory, mutate, openDialog, confirmAction);
const dockDrag = new DockDrag(
  $("#dock"),
  async (id, pinned, collection) => {
    if (!state) return;
    await mutate({ type: "set-pinned", id, pinned, collection });
    toast(pinned ? "已加入 Dock" : "已移出 Dock，原条目仍保留在分类中");
  },
  (error) => toast(error.message),
  async (operation) => {
    const dragAction = operation.type;
    if (operation.type === "create-folder") {
      const target = state.document.shortcuts.find((item) => item.id === operation.targetId && !item.deleted);
      if (!target) throw new Error("目标网站不存在或已删除");
      operation = { type: "save-folder", value: {
        id: crypto.randomUUID(), name: "新分组", pinned: false,
        categoryId: activeCategory,
        order: target.order, memberIds: [target.id, operation.id],
      } };
    }
    await mutate(operation);
    if (dragAction === "create-folder") toast("分组已创建，可点击展开或右键改名");
    else if (dragAction === "set-folder") toast(operation.folderId ? "已加入分组" : "已移出分组");
    else toast("位置已保存");
  },
  () => activeCategory,
);

function render() {
  if (!state) return;
  // 重绘会替换拖动源节点，先取消会话，避免残留或误修改固定状态。
  dockDrag.clear();
  const doc = state.document;
  if (
    !doc.categories.some((item) => item.id === activeCategory && !item.deleted)
  )
    activeCategory = fallbackCategory(doc)?.id;
  renderNavigation(doc.categories, activeCategory);
  renderLinks(doc, activeCategory);
  folderUI.render();
  renderTodos(doc.todos);
  todoUI.render();
  renderCalendar(calendarMonth);
  weatherUI.update(doc.widgets.find(item => item.type === "weather" && !item.deleted));
  renderSync(state);
  wallpaper(doc.settings);
  wallpaperUI.update();
  $("#search-engine").value = doc.settings.engine;
  $("#manage-category").hidden = !activeCategory;
  $(".links-section").classList.toggle("editing", editing);
  $("#edit-mode").classList.toggle("active", editing);
  $("#edit-mode").firstChild.textContent = editing ? "完成整理 " : "整理 ";
}

async function mutate(operation) {
  const result = await request({ type: "mutate", operation });
  state.document = result.document;
  render();
}

function openDialog(selector) {
  const dialog = $(selector);
  dialog.querySelectorAll(".form-error").forEach((node) => {
    node.textContent = "";
  });
  if (!dialog.open) dialog.showModal();
}

function shortcutDialog(id, folderId) {
  const form = $("#shortcut-form");
  form.reset();
  const item = state.document.shortcuts.find(
    (item) => item.id === id && !item.deleted,
  );
  const folder = activeFolder(state.document, item?.folderId ?? folderId);
  const selected = new Set(item ? memberships(item) : [folder?.categoryId ?? activeCategory]);
  if (folder) selected.add(folder.categoryId);
  const categories = state.document.categories.filter((item) => !item.deleted).sort((a,b) => a.order - b.order || a.id.localeCompare(b.id));
  const select = $("#shortcut-category");
  select.replaceChildren(
    ...categories.map((item) => {
      const label = el("label", "check-row");
      const input = el("input");
      input.type = "checkbox";
      input.name = "categoryIds";
      input.value = item.id;
      input.checked = selected.has(item.id);
      label.append(input, el("span", "", item.name));
      return label;
    }),
  );
  if (item) {
    for (const key of [
      "id",
      "name",
      "url",
      "color",
      "icon",
      "order",
    ])
      form.elements.namedItem(key).value = item[key];
    form.elements.pinned.checked = item.pinned;
  } else {
    form.elements.id.value = crypto.randomUUID();
    form.elements.icon.value = "";
    form.elements.order.value =
      Math.max(0, ...orderedItems(state.document, null).map((item) => item.order)) +
      1;
  }
  $("#shortcut-dialog-title").textContent = item
    ? "编辑快捷方式"
    : "添加快捷方式";
  $("#delete-shortcut").hidden = !item;
  const folders = state.document.folders.filter((entry) => !entry.deleted);
  const ungrouped = el("option", "", "不加入分组");
  ungrouped.value = "";
  $("#shortcut-folder").replaceChildren(ungrouped, ...folders.map((entry) => {
    const option = el("option", "", entry.name);
    option.value = entry.id;
    return option;
  }));
  $("#shortcut-folder").value = activeFolder(state.document, item?.folderId)?.id ?? folderId ?? "";
  shortcutIcons.reset(item);
  openDialog("#shortcut-dialog");
  form.elements.name.focus();
}

function settingsTab(tab) {
  for (const button of document.querySelectorAll("[data-tab]")) {
    const active = button.dataset.tab === tab;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    $("#panel-" + button.dataset.tab).hidden = !active;
  }
  if (tab === "translation") void translationSettings.load();
}

function categoryDialog(id) {
  const form = $("#category-form");
  const item = state.document.categories.find(item => item.id === id && !item.deleted);
  if (id && !item) return;
  form.reset();
  form.elements.id.value = item?.id ?? "";
  form.elements.name.value = item?.name ?? "";
  $("#category-dialog-title").textContent = item ? "管理分类" : "新增分类";
  $("#category-form [type=submit]").textContent = item ? "保存分类" : "创建分类";
  $("#delete-category").hidden = !item;
  openDialog("#category-dialog");
  form.elements.name.focus();
}

$("#delete-category").addEventListener("click", async () => {
  const id = $("#category-form").elements.id.value;
  const item = state.document.categories.find(item => item.id === id && !item.deleted);
  if (!item) return;
  const button = $("#delete-category");
  button.disabled = true;
  try {
    const target = fallbackCategory(state.document, id);
    if (!target) throw new Error("最后一个分类不能删除");
    if (!(await confirmAction(`删除「${item.name}」分类？`, `快捷方式保留其他分类归属。没有其他归属的网站、分组和小组件转入「${target.name}」，内容保留。开启云同步后，删除结果会同步到其他设备。`))) return;
    await mutate({ type: "delete-category", id });
    $("#category-dialog").close();
    toast("分类已删除，原有内容已保留");
  } catch (error) {
    $("#category-form .form-error").textContent = error.message;
  } finally { button.disabled = false; }
});

function widgetDialog(id) {
  const item = state.document.widgets.find(
    (item) => item.id === id && !item.deleted,
  );
  if (!item) return;
  const form = $("#widget-form");
  form.reset();
  form.elements.id.value = id;
  const categories = [
    ...state.document.categories.filter((item) => !item.deleted),
  ];
  const options = categories.map((item) => {
    const option = el("option", "", item.name);
    option.value = item.id;
    return option;
  });
  if (!categories.some((category) => category.id === item.categoryId)) {
    const option = el("option", "", "未分类");
    option.value = item.categoryId;
    options.push(option);
  }
  form.elements.categoryId.replaceChildren(...options);
  form.elements.categoryId.value = item.categoryId;
  form.elements.pinned.checked = item.pinned;
  weatherUI.edit(item);
  $("#widget-dialog-title").textContent =
    "编辑" + WIDGETS.find((widget) => widget.type === item.type).name + "组件";
  openDialog("#widget-dialog");
}

function widgetCatalog() {
  $("#widget-catalog").replaceChildren(
    ...WIDGETS.map((meta) => {
      const row = el("div", "widget-catalog-row");
      const label = el("span", "", meta.name);
      const exists = state.document.widgets.some(
        (item) => item.type === meta.type && !item.deleted,
      );
      const button = el("button", "button", exists ? "已添加" : "添加");
      button.disabled = exists;
      button.dataset.addWidget = meta.type;
      button.dataset.action = "add-widget";
      row.append(label, button);
      return row;
    }),
  );
  openDialog("#widget-catalog-dialog");
}

submit("#widget-form", async (form) => {
  const item = state.document.widgets.find(
    (item) => item.id === form.elements.id.value && !item.deleted,
  );
  if (!item) throw new Error("组件已被移除");
  await mutate({
    type: "upsert",
    collection: "widgets",
    value: {
      ...item,
      categoryId: form.elements.categoryId.value,
      pinned: form.elements.pinned.checked,
      ...(item.type === "weather" ? { location: weatherUI.selected } : {}),
    },
  });
  $("#widget-dialog").close();
  toast("组件已保存");
});
$("#remove-widget").addEventListener("click", async () => {
  try {
    await mutate({
      type: "delete",
      collection: "widgets",
      id: $("#widget-form").elements.id.value,
    });
    $("#widget-dialog").close();
    toast("组件已移除，可从添加组件恢复");
  } catch (error) {
    $("#widget-form .form-error").textContent = error.message;
  }
});
$("#widget-preview-dialog").addEventListener("close", () => {
  if (state) render();
});

function settingsDialog(tab = "appearance") {
  const settings = state.document.settings;
  const appearance = $("#appearance-form");
  for (const key of ["engine", "stockName", "stockCode", "stockUrl", "overlay"])
    appearance.elements.namedItem(key).value = settings[key];
  appearance.elements.background.value = settings.background;
  appearance.elements.openInNewTab.checked = settings.openInNewTab;
  pendingBackground = settings.customBackground;
  pendingBackgroundAttribution = settings.backgroundAttribution;
  $("#background-upload").value = "";
  $("#background-message").textContent =
    "支持 JPG、PNG、WebP，自动压缩后保存与同步。";
  $(".wallpaper-option.custom").style.backgroundImage = pendingBackground
    ? `url("${pendingBackground}")`
    : "";
  $("#overlay-output").textContent = settings.overlay + "%";
  const webdav = $("#webdav-form");
  for (const key of ["url", "username", "password"])
    webdav.elements.namedItem(key).value = state.webdav[key];
  webdav.elements.enabled.checked = state.webdav.enabled;
  if (!translationSettings.busy) translationSettings.loaded = false;
  openDialog("#settings-dialog");
  settingsTab(tab);
}

function confirmAction(title, message) {
  return new Promise((resolve) => {
    const dialog = $("#confirm-dialog");
    $("#confirm-title").textContent = title;
    $("#confirm-message").textContent = message;
    dialog.returnValue = "";
    const confirm = () => dialog.close("confirm");
    $("#confirm-button").addEventListener("click", confirm);
    dialog.addEventListener(
      "close",
      () => {
        $("#confirm-button").removeEventListener("click", confirm);
        resolve(dialog.returnValue === "confirm");
      },
      { once: true },
    );
    dialog.showModal();
  });
}

function submit(selector, handler) {
  $(selector).addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const error =
      form.querySelector(".form-error") ||
      form.closest("dialog").querySelector(".form-error");
    error.textContent = "";
    const button =
      form.querySelector("[type=submit]") || form.querySelector("button");
    button.disabled = true;
    try {
      await handler(form);
    } catch (issue) {
      error.textContent = issue.message;
    } finally {
      button.disabled = false;
    }
  });
}

submit("#shortcut-form", async (form) => {
  const fields = Object.fromEntries(new FormData(form));
  const folder = activeFolder(state.document, fields.folderId);
  const categoryIds = [...form.querySelectorAll('[name="categoryIds"]:checked')].map(input => input.value);
  if (!categoryIds.length) throw new Error("请至少选择一个分类");
  if (folder && !categoryIds.includes(folder.categoryId)) throw new Error("请勾选所属分组所在的分类，或选择不加入分组");
  await mutate({
    type: "upsert",
    collection: "shortcuts",
    value: {
      id: fields.id,
      name: fields.name.trim(),
      url: safeUrl(fields.url),
      color: form.elements.color.value,
      categoryId: folder?.categoryId ?? categoryIds[0],
      categoryIds,
      folderId: folder?.id ?? "",
      ...shortcutIcons.value(),
      order: Number(fields.order),
      pinned: form.elements.pinned.checked,
    },
  });
  $("#shortcut-dialog").close();
  toast("快捷方式已保存");
});
$("#shortcut-folder").addEventListener("change", event => {
  const folder = activeFolder(state.document, event.target.value);
  if (folder) for (const input of document.querySelectorAll('#shortcut-category [name="categoryIds"]'))
    if (input.value === folder.categoryId) input.checked = true;
});

submit("#category-form", async (form) => {
  const existing = state.document.categories.find(item => item.id === form.elements.id.value && !item.deleted);
  if (form.elements.id.value && !existing) throw new Error("分类不存在或已删除");
  const id = existing?.id ?? crypto.randomUUID();
  const order =
    Math.max(
      0,
      ...state.document.categories
        .filter((item) => !item.deleted)
        .map((item) => item.order),
    ) + 1;
  await mutate({
    type: "upsert",
    collection: "categories",
    value: { id, name: form.elements.name.value.trim(), icon: existing?.icon ?? "globe", order: existing?.order ?? order },
  });
  activeCategory = id;
  render();
  $("#category-dialog").close();
  toast(existing ? "分类已保存" : "分类已创建");
});

submit("#appearance-form", async (form) => {
  const fields = Object.fromEntries(new FormData(form));
  await mutate({
    type: "settings",
    value: {
      engine: fields.engine,
      background: fields.background,
      customBackground: pendingBackground,
      backgroundAttribution: fields.background === 'custom' ? pendingBackgroundAttribution : null,
      overlay: Number(fields.overlay),
      openInNewTab: form.elements.openInNewTab.checked,
      stockName: fields.stockName.trim(),
      stockCode: fields.stockCode.trim(),
      stockUrl: safeUrl(fields.stockUrl),
    },
  });
  toast("页面设置已保存");
});

submit("#webdav-form", async (form) => {
  const fields = Object.fromEntries(new FormData(form));
  const config = fields.url.trim()
    ? normalizeConfig({ ...fields, enabled: form.elements.enabled.checked })
    : { url: "", username: "", password: "", enabled: false };
  if (config.url) {
    // permissions.request 必须直接来自用户的保存操作。
    const granted = await chrome.permissions.request({
      origins: [permissionOrigin(config.url)],
    });
    if (!granted) throw new Error("未获得服务器访问权限，请允许访问后重试");
  }
  const result = await request({ type: "configure", config });
  state.webdav = result.webdav;
  state.syncStatus = { phase: "idle", lastSuccess: 0, error: "" };
  $("#connection-test-result").hidden = true;
  renderSync(state);
  toast("连接配置已保存，可以测试连接或立即同步");
});

$("#search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  try {
    const url = searchTarget(
      $("#search-input").value,
      $("#search-engine").value,
    );
    if (state.document.settings.openInNewTab)
      window.open(url, "_blank", "noopener,noreferrer");
    else location.assign(url);
  } catch (error) {
    toast(error.message);
  }
});

$("#search-engine").addEventListener("change", async (event) => {
  try {
    await mutate({ type: "settings", value: { engine: event.target.value } });
  } catch (error) {
    render();
    toast(error.message);
  }
});

$("#overlay-input").addEventListener("input", (event) => {
  $("#overlay-output").textContent = event.target.value + "%";
});

$("#background-upload").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  const button = $("#appearance-form [type=submit]");
  button.disabled = true;
  try {
    pendingBackground = await compressImage(file);
    pendingBackgroundAttribution = null;
    $("#appearance-form").elements.background.value = "custom";
    $(".wallpaper-option.custom").style.backgroundImage =
      `url("${pendingBackground}")`;
    $("#background-message").textContent =
      "背景已准备好，点击「保存设置」应用。";
  } catch (error) {
    $("#appearance-form .form-error").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$("#import-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 6000000)
      throw new Error("数据文件过大，请选择 6 MB 以内的 WorkTab 备份");
    const document = validateDocument(JSON.parse(await file.text()));
    if (
      await confirmAction(
        "导入这份备份？",
        "当前网站、分类、待办和页面设置将被替换。开启同步后，会同步到其他设备。",
      )
    ) {
      await mutate({ type: "import", document });
      toast("设置已导入");
    }
  } catch (error) {
    $("#panel-data .form-error").textContent = "导入失败：" + error.message;
  } finally {
    event.target.value = "";
  }
});

async function action(button) {
  if (await folderUI.action(button)) return;
  switch (button.dataset.action) {
    case "weather-settings":
      widgetDialog("widget-weather");
      break;
    case "weather-refresh":
      await weatherUI.manualRefresh();
      break;
    case "add-widgets":
      widgetCatalog();
      break;
    case "edit-widget":
      widgetDialog(button.dataset.id);
      break;
    case "add-widget": {
      const seed = createDefaultWidgets().find(
        (item) => item.type === button.dataset.addWidget,
      ) ?? (button.dataset.addWidget === "weather" ? {
        id: "widget-weather", type: "weather", categoryId: "home", pinned: false, location: null,
      } : null);
      if (
        !seed ||
        state.document.widgets.some(
          (item) => item.id === seed.id && !item.deleted,
        )
      )
        break;
      const order =
        Math.max(0, ...orderedItems(state.document, null).map((item) => item.order)) +
        1;
      await mutate({
        type: "upsert",
        collection: "widgets",
        value: {
          ...seed,
          order,
          categoryId: activeCategory,
        },
      });
      $("#widget-catalog-dialog").close();
      toast("组件已添加");
      if (seed.type === "weather") widgetDialog(seed.id);
      break;
    }
    case "open-widget": {
      const item = state.document.widgets.find(
        (item) => item.id === button.dataset.id && !item.deleted,
      );
      if (!item) break;
      if (item.type === "todo") todoUI.open();
      else if (item.type === "manage") {
        activeCategory = fallbackCategory(state.document)?.id;
        editing = true;
        render();
      } else if (item.type === "stock") {
        const link = document.createElement("a");
        link.href = state.document.settings.stockUrl;
        link.target = state.document.settings.openInNewTab ? "_blank" : "_self";
        link.rel = "noopener noreferrer";
        link.click();
      } else {
        $("#widget-preview-dialog").dataset.widgetId = item.id;
        previewWidget(item);
        openDialog("#widget-preview-dialog");
        renderCalendar(calendarMonth);
      }
      break;
    }
    case "category":
      activeCategory = button.dataset.id;
      render();
      break;
    case "add-category":
      categoryDialog();
      break;
    case "manage-category":
      categoryDialog(activeCategory);
      break;
    case "settings":
      settingsDialog();
      break;
    case "wallpapers":
      wallpaperUI.open();
      break;
    case "sync-settings":
      settingsDialog("sync");
      break;
    case "add-shortcut":
      shortcutDialog(undefined, button.dataset.folderId);
      break;
    case "edit-shortcut":
      shortcutDialog(button.dataset.id);
      break;
    case "manage-shortcuts":
      activeCategory = fallbackCategory(state.document)?.id;
      editing = true;
      render();
      toast("点击网站旁的铅笔即可编辑；也可以在网站上点击右键");
      break;
    case "edit-mode":
      editing = !editing;
      render();
      break;
    case "todos":
      todoUI.open();
      break;
    case "previous-month":
      calendarMonth.setMonth(calendarMonth.getMonth() - 1);
      renderCalendar(calendarMonth);
      break;
    case "next-month":
      calendarMonth.setMonth(calendarMonth.getMonth() + 1);
      renderCalendar(calendarMonth);
      break;
    case "close":
      button.closest("dialog")?.close();
      break;
    case "test-connection": {
      button.disabled = true;
      const connectionResult = $("#connection-test-result");
      connectionResult.hidden = false;
      connectionResult.className = "";
      connectionResult.textContent = "正在测试连接…";
      try {
        await request({ type: "test" });
        connectionResult.textContent = "连接成功，目录可访问；点击「立即同步」验证文件读写。";
        connectionResult.className = "success";
        toast("连接成功，WebDAV 目录可访问");
      } catch (error) {
        connectionResult.textContent = "连接测试失败：" + error.message;
        connectionResult.className = "error";
        throw error;
      } finally {
        button.disabled = false;
        connectionResult.scrollIntoView({ block: "nearest" });
      }
      break;
    }
    case "grant-download-host": {
      const host = state.syncStatus.needsPermission;
      if (!host) return;
      // 申请权限必须在用户点击回调的首次 await 之前调用。
      const granted = await chrome.permissions.request({ origins: [host] });
      if (!granted) throw new Error("未获得下载服务器访问权限，本地数据已保留，可稍后重新授权");
      state = await request({ type: "sync" });
      render();
      toast("工作台已同步");
      break;
    }
    case "sync-now":
      button.disabled = true;
      try {
        state = await request({ type: "sync" });
        render();
        toast("工作台已同步");
      } finally {
        button.disabled = false;
        if ($("#settings-dialog").open)
          $(".sync-status-box").scrollIntoView({ block: "nearest" });
      }
      break;
    case "export": {
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(validateDocument(state.document), null, 2)], {
          type: "application/json",
        }),
      );
      const link = el("a");
      link.href = url;
      link.download = `WorkTab-${new Date().toLocaleDateString("sv-SE")}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      break;
    }
    case "reset":
      if (
        await confirmAction(
          "恢复默认设置？",
          "网站和页面设置将恢复默认，待办将清空。WebDAV 配置会保留；开启同步后会同步到其他设备。",
        )
      ) {
        await mutate({ type: "reset" });
        toast("已恢复默认设置");
      }
      break;
  }
}

document.addEventListener("click", async (event) => {
  const tab = event.target.closest("[data-tab]");
  if (tab) {
    settingsTab(tab.dataset.tab);
    return;
  }
  const button = event.target.closest("[data-action]");
  if (!button || !state) return;
  try {
    await action(button);
  } catch (error) {
    toast(error.message);
  }
});

$("#delete-shortcut").addEventListener("click", async () => {
  const id = $("#shortcut-form").elements.id.value;
  try {
    if (
      !(await confirmAction(
        "删除这个快捷方式？",
        "开启云同步后，删除也会同步到其他设备。",
      ))
    )
      return;
    await mutate({ type: "delete", collection: "shortcuts", id });
    $("#shortcut-dialog").close();
    toast("快捷方式已删除");
  } catch (error) {
    $("#shortcut-form .form-error").textContent = error.message;
  }
});

document.addEventListener("contextmenu", (event) => {
  const category = event.target.closest('#categories [data-action="category"]');
  if (category) {
    event.preventDefault();
    categoryDialog(category.dataset.id);
    return;
  }
  const folder = event.target.closest(".folder-tile, .dock-folder");
  if (folder) {
    event.preventDefault();
    folderUI.edit(folder.dataset.layoutItem ?? folder.dataset.id);
    return;
  }
  const tile = event.target.closest(".shortcut");
  const edit = tile?.querySelector('[data-action="edit-shortcut"]');
  if (edit) {
    event.preventDefault();
    shortcutDialog(edit.dataset.id);
  }
});

$(".avatar").addEventListener("click", (event) => {
  event.preventDefault();
  activeCategory = fallbackCategory(state.document)?.id;
  render();
});
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      dialog.close();
  });
}

$(".settings-tabs").addEventListener("keydown", (event) => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const tabs = [...document.querySelectorAll("[data-tab]")];
  let index = tabs.indexOf(event.target);
  if (index < 0) return;
  event.preventDefault();
  if (event.key === "Home") index = 0;
  else if (event.key === "End") index = tabs.length - 1;
  else
    index =
      (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) %
      tabs.length;
  settingsTab(tabs[index].dataset.tab);
  tabs[index].focus();
});

$(".settings-trigger").append(icon("settings"));
$(".sidebar-add").append(icon("plus-circle"));
$(".search-submit").append(icon("search"));
$("#todo-illustration").append(icon("todo"));
$("#cloud-icon").append(icon("cloud"));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !state) return;
  if (!changes.document && !changes.webdav && !changes.syncStatus) return;
  if (changes.document) state.document = changes.document.newValue;
  if (changes.webdav) state.webdav = changes.webdav.newValue;
  if (changes.syncStatus) state.syncStatus = changes.syncStatus.newValue;
  render();
});

try {
  state = await request({ type: "open" });
  render();
  if (new URLSearchParams(location.search).get("settings") === "translation")
    settingsDialog("translation");
} catch (error) {
  toast(error.message);
}
setInterval(() => renderCalendar(calendarMonth), 60000);
setInterval(() => { if (!document.hidden) void weatherUI.refresh(); }, 15 * 60 * 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) void weatherUI.refresh(); });
