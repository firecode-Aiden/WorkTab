import { SYSTEM_ICONS, iconText, textForeground } from "./icon-data.js";
import { WIDGETS, orderedItems } from "./workspace-data.js";
import { folderMembers } from "./folder-data.js";

export const $ = (selector) => document.querySelector(selector);
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
const LINE_ICONS = new Set([
  ...SYSTEM_ICONS.map(([id]) => id),
  "home",
  "briefcase",
  "tools",
  "sparkles",
  "book",
  "chat",
  "bag",
  "globe",
  "code",
  "plus",
  "plus-circle",
  "settings",
  "cloud",
  "search",
  "edit",
  "trash",
  "todo",
]);
const BRAND_ICONS = new Set([
  "pilot",
  "orbit",
  "hex",
  "metaso",
  "ima",
  "bolt",
  "docs",
  "miner",
  "chip",
  "cat",
  "auto",
  "mermaid",
  "fn",
  "circuit",
  "pen",
  "gmail",
  "youtube",
  "orange",
  "read",
  "doubao",
  "deepseek",
  "openai",
]);
const SOFT_ICONS = new Set(["pilot", "hex", "ima", "chip", "cat"]);
const LOGO_TEXT = {
  wuli: "WL",
  youmind: "um",
  ys: "YS",
  bilibili: "bilibili",
  zhihu: "知",
  kimi: "K",
  kod: "kod",
};

export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  const key = LINE_ICONS.has(name) || BRAND_ICONS.has(name) ? name : "globe";
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", LINE_ICONS.has(key) ? "0 0 24 24" : "0 0 48 48");
  if (LINE_ICONS.has(key)) {
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
  }
  use.setAttribute("href", `assets/icons.svg#${key}`);
  svg.append(use);
  return svg;
}

export function brand(item) {
  const type = item.iconType ?? (item.icon ? "system" : "text");
  const tile = el(
    "span",
    "site-icon" +
      (type === "system" && SOFT_ICONS.has(item.icon) ? " soft-icon" : ""),
  );
  tile.style.setProperty("--icon-color", item.color);
  tile.classList.toggle("transparent-icon", item.iconTransparent === true);
  const foreground = item.iconTransparent ? "var(--transparent-icon-foreground, #ffffff)" : textForeground(item.color);
  if ((type === "upload" || type === "website") && item.iconImage) {
    const image = el("img", "site-icon-image");
    image.src = item.iconImage;
    image.alt = "";
    image.draggable = false;
    image.addEventListener(
      "error",
      () => {
        image.remove();
        const label = el("span", "logo-text", iconText(item.name));
        label.style.color = foreground;
        tile.append(label);
      },
      { once: true },
    );
    tile.append(image);
  } else if (
    type === "system" &&
    (BRAND_ICONS.has(item.icon) || LINE_ICONS.has(item.icon))
  ) {
    tile.style.color = foreground;
    tile.append(icon(item.icon));
  } else {
    const text =
      type === "system"
        ? LOGO_TEXT[item.icon] || iconText(item.name)
        : iconText(item.name);
    const label = el("span", "logo-text", text);
    if (text === "bilibili") label.style.fontSize = "12px";
    label.style.color = foreground;
    tile.append(label);
  }
  return tile;
}

export function siteLink(item, newTab = true) {
  const a = el("a");
  a.dataset.shortcutId = item.id;
  a.dataset.layoutId = item.id;
  a.dataset.layoutCollection = "shortcuts";
  a.draggable = true;
  a.href = item.url;
  a.title = item.name;
  a.setAttribute("aria-label", item.name);
  if (newTab) a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.append(brand(item));
  return a;
}

export function shortcut(item, settings, editable = false) {
  const tile = el("div", "shortcut");
  tile.dataset.layoutItem = item.id;
  tile.dataset.layoutCollection = "shortcuts";
  const a = siteLink(item, settings.openInNewTab);
  a.append(el("span", "shortcut-name", item.name));
  tile.append(a);
  if (editable) {
    const edit = el("button", "shortcut-edit");
    edit.dataset.action = "edit-shortcut";
    edit.dataset.id = item.id;
    edit.title = `编辑 ${item.name}`;
    edit.setAttribute("aria-label", edit.title);
    edit.append(icon("edit"));
    tile.append(edit);
  }
  return tile;
}

export function renderNavigation(categories, active) {
  const nav = $("#categories");
  nav.replaceChildren();
  const ordered = categories
    .filter((item) => !item.deleted)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  for (const item of ordered) {
    const button = el(
      "button",
      "nav-item" + (active === item.id ? " active" : ""),
    );
    button.dataset.action = "category";
    button.dataset.id = item.id;
    button.title = item.name;
    button.setAttribute("aria-label", item.name);
    button.setAttribute("aria-pressed", String(active === item.id));
    button.append(icon(item.icon), el("span", "nav-label", item.name));
    nav.append(button);
  }
}

export function folderPreview(doc, item, clickable = false) {
  const preview = el("span", "folder-preview");
  const members = folderMembers(doc, item.id);
  for (const member of members.slice(0, 4)) {
    if (clickable) {
      const link = siteLink(member, doc.settings.openInNewTab);
      link.className = "folder-preview-link";
      link.draggable = false;
      preview.append(link);
    } else preview.append(brand(member));
  }
  if (!members.length) preview.append(icon("plus"));
  return preview;
}

function folderTile(doc, item, dock = false) {
  const button = el("button", "folder-open");
  button.type = "button";
  button.draggable = true;
  button.dataset.layoutId = item.id;
  button.dataset.layoutCollection = "folders";
  button.dataset.action = "open-folder";
  button.dataset.id = item.id;
  const count = folderMembers(doc, item.id).length;
  button.setAttribute("aria-label", `${item.name}，${count} 个网站`);
  button.title = item.name;
  if (dock) {
    button.classList.add("dock-folder");
    button.append(folderPreview(doc, item));
    return button;
  }
  button.setAttribute("aria-haspopup", "dialog");
  const tile = el("div", "folder-tile");
  tile.draggable = true;
  tile.dataset.layoutId = item.id;
  tile.dataset.layoutItem = item.id;
  tile.dataset.layoutCollection = "folders";
  const edit = el("button", "folder-edit shortcut-edit");
  edit.dataset.action = "edit-folder";
  edit.dataset.id = item.id;
  edit.setAttribute("aria-label", `管理分组 ${item.name}`);
  edit.append(icon("edit"));
  tile.append(button, folderPreview(doc, item, true),
    el("span", "folder-name", item.name), el("span", "folder-count", `${count} 个网站`), edit);
  return tile;
}

function workspaceTile(doc, item) {
  if (item.collection === "widgets") return widgetTile(item);
  if (item.collection === "folders") return folderTile(doc, item);
  return shortcut(item, doc.settings, true);
}

function dockTile(doc, item) {
  if (item.collection === "widgets") return dockWidget(item);
  if (item.collection === "folders") return folderTile(doc, item, true);
  return siteLink(item, doc.settings.openInNewTab);
}

const widgetNodes = new Map(
  [...document.querySelectorAll("#widget-storage > .widget")].map((node) => [
    node.dataset.widgetType,
    node,
  ]),
);

function widgetTile(item) {
  const meta = WIDGETS.find((widget) => widget.type === item.type);
  const node = widgetNodes.get(item.type);
  node.dataset.layoutItem = item.id;
  node.dataset.layoutCollection = "widgets";
  if (!node.querySelector(".widget-controls")) {
    const controls = el("div", "widget-controls");
    const move = el("button", "widget-drag", "⠿");
    move.type = "button";
    move.draggable = true;
    move.dataset.layoutId = item.id;
    move.dataset.layoutCollection = "widgets";
    move.setAttribute("aria-label", `移动${meta.name}`);
    move.title = "拖动调整位置或移动分类";
    const edit = el("button", "widget-edit");
    edit.type = "button";
    edit.dataset.action = "edit-widget";
    edit.dataset.id = item.id;
    edit.setAttribute("aria-label", `编辑${meta.name}组件`);
    edit.append(icon("edit"));
    controls.append(move, edit);
    node.prepend(controls);
  }
  return node;
}

function dockWidget(item) {
  const meta = WIDGETS.find((widget) => widget.type === item.type);
  const button = el("button", "dock-widget");
  button.type = "button";
  button.draggable = true;
  button.dataset.widgetId = item.id;
  button.dataset.layoutId = item.id;
  button.dataset.layoutCollection = "widgets";
  button.dataset.action = "open-widget";
  button.dataset.id = item.id;
  button.setAttribute("aria-label", meta.name);
  button.title = meta.name;
  button.append(brand({ ...meta, iconType: "system" }));
  return button;
}

export function renderLinks(doc, active) {
  const items = [
    ...doc.shortcuts.filter((item) => !item.deleted).map((item) => ({ ...item, collection: "shortcuts" })),
    ...doc.widgets.filter(item => !item.deleted).map(item => ({ ...item, collection: "widgets" })),
    ...doc.folders.filter(item => !item.deleted).map(item => ({ ...item, collection: "folders" })),
  ].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const visible = orderedItems(doc, active);
  for (const node of widgetNodes.values()) $("#widget-storage").append(node);
  const grid = $("#shortcuts");
  grid.replaceChildren();
  if (!visible.length)
    grid.append(el("p", "empty-grid", "这里还很安静，添加一个常用网站吧。"));
  for (const item of visible)
    grid.append(workspaceTile(doc, item));
  const add = el("button", "add-shortcut");
  add.dataset.action = "add-shortcut";
  add.setAttribute("aria-label", "添加快捷方式");
  const square = el("span", "site-icon");
  square.append(icon("plus"));
  add.append(square, el("span", "", "添加网站"));
  grid.append(add);
  $("#dock").replaceChildren(
    ...items
      .filter((item) => item.pinned)
      .map((item) => dockTile(doc, item)),
  );
  if (!items.some((item) => item.pinned))
    $("#dock").append(el("span", "dock-empty", "拖入网站到 Dock"));
  $("#dock").title = "拖入快捷方式添加到 Dock；将图标拖到 Dock 外移除";
  $("#section-title").textContent = doc.categories.find(item => item.id === active && !item.deleted)?.name || "我的工作空间";
  $("#stock-name").textContent = doc.settings.stockName;
  $("#stock-code").textContent = `基金 ${doc.settings.stockCode}`;
  $("#stock-link").href = doc.settings.stockUrl;
  $("#stock-link").target = doc.settings.openInNewTab ? "_blank" : "_self";
  const preview = $("#widget-preview-dialog");
  if (preview.open) {
    const item = doc.widgets.find(
      (item) => item.id === preview.dataset.widgetId && !item.deleted,
    );
    if (item) $("#widget-preview-body").append(widgetTile(item));
    else preview.close();
  }
}

export function previewWidget(item) {
  $("#widget-preview-body").append(widgetTile(item));
}

export function renderCalendar(month) {
  const today = new Date();
  const year = month.getFullYear();
  const index = month.getMonth();
  $("#today-number").textContent = today.getDate();
  $("#today-weekday").textContent =
    "星期" + ["日", "一", "二", "三", "四", "五", "六"][today.getDay()];
  $("#today-date").textContent =
    `${today.getFullYear()}年${today.getMonth() + 1}月`;
  $("#calendar-title").textContent =
    `${year} / ${String(index + 1).padStart(2, "0")}`;
  const offset = (new Date(year, index, 1).getDay() + 6) % 7;
  const total = new Date(year, index + 1, 0).getDate();
  const cells = Math.ceil((offset + total) / 7) * 7;
  const days = $("#calendar-days");
  days.replaceChildren();
  days.style.gridAutoRows = cells > 35 ? "15px" : "";
  for (let i = 0; i < cells; i++) {
    const date = new Date(year, index, i - offset + 1);
    const cell = el("span", "", date.getDate());
    if (date.getMonth() !== index) cell.classList.add("outside");
    if (i % 7 >= 5) cell.classList.add("weekend");
    if (date.toDateString() === today.toDateString()) {
      cell.classList.add("is-today");
      cell.setAttribute("aria-current", "date");
    }
    days.append(cell);
  }
}

export function renderTodos(todos) {
  const live = todos
    .filter((item) => !item.deleted)
    .sort(
      (a, b) => Number(a.done) - Number(b.done) || b.updatedAt - a.updatedAt,
    );
  const pending = live.filter((item) => !item.done);
  $("#today-count").textContent = pending.length;
  $("#todo-title").textContent = pending.length
    ? `${pending.length} 件待办`
    : "Todo";
  $("#todo-preview").textContent = pending[0]?.text || "给今天一个小目标";
  $(".todo-card").classList.toggle("has-todos", pending.length > 0);
}

export function wallpaper(settings) {
  const node = $("#wallpaper");
  const image =
    settings.background === "custom"
      ? settings.customBackground
      : `assets/${settings.background}.jpg`;
  node.style.backgroundImage = `url("${image}")`;
  document.documentElement.style.setProperty(
    "--overlay",
    settings.overlay / 100,
  );
}

export function renderSync(state) {
  const { webdav, syncStatus } = state;
  const configured = Boolean(webdav.url);
  let label = configured
    ? webdav.enabled
      ? "自动同步已开启"
      : "手动同步"
    : "本地工作台";
  let detail = configured
    ? "可以测试连接或立即同步。"
    : "配置 WebDAV 后即可开始同步。";
  if (syncStatus.phase === "syncing") {
    label = "正在同步";
    detail = "正在合并本地与云端数据…";
  } else if (syncStatus.phase === "error") {
    label = "同步失败";
    detail = syncStatus.error;
  } else if (syncStatus.lastSuccess) {
    detail =
      "上次成功：" + new Date(syncStatus.lastSuccess).toLocaleString("zh-CN");
    if (syncStatus.protectedWrite === false)
      detail += "。此服务器未提供强 ETag，同时写入的保护有限。";
  }
  $("#sync-status-title").textContent = label;
  $("#sync-status-detail").textContent = detail;
  $("#sync-status-dot").className = "status-dot " + syncStatus.phase;
  const indicator = $("#sync-indicator");
  indicator.replaceChildren(icon("cloud"), el("span", "", label));
  indicator.dataset.phase = syncStatus.phase;
  indicator.dataset.action = configured ? "sync-now" : "sync-settings";
  indicator.disabled = syncStatus.phase === "syncing";
  const actionLabel = configured ? "立即同步" : "配置 WebDAV 云同步";
  indicator.setAttribute("aria-label", actionLabel);
  indicator.title = actionLabel + "。" + detail;
  $("#test-connection").disabled =
    !configured || syncStatus.phase === "syncing";
  $("#sync-now").disabled = !configured || syncStatus.phase === "syncing";
  const grantDownload = $("#grant-download-host");
  const downloadHost = syncStatus.needsPermission;
  grantDownload.hidden = syncStatus.phase !== "error" || !downloadHost;
  grantDownload.disabled = syncStatus.phase === "syncing";
  grantDownload.title = downloadHost || "";
}

let toastTimer;
export function toast(text) {
  const node = $("#toast");
  clearTimeout(toastTimer);
  // 重新进入顶层，确保新打开的 modal dialog 也不会遮住提示。
  if (node.matches(":popover-open")) node.hidePopover();
  // 顶层 Popover 若仍在弹窗外，会受到 modal 的 inert 限制。
  // 放入当前弹窗也让状态消息能被辅助工具读取。
  const dialogs = [...document.querySelectorAll("dialog:modal")];
  const active = document.activeElement?.closest("dialog:modal");
  const parent = active || dialogs.at(-1) || document.body;
  if (node.parentElement !== parent) parent.append(node);
  node.textContent = text;
  node.showPopover();
  node.classList.add("visible");
  toastTimer = setTimeout(() => {
    node.classList.remove("visible");
    if (node.matches(":popover-open")) node.hidePopover();
  }, 4500);
}
