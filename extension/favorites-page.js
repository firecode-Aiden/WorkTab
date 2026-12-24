import { FAVORITES_KEY, FAVORITE_TYPES, findFavorites } from "./favorites-data.js";

const $ = selector => document.querySelector(selector);
const grid = $("#favorites-grid");
const search = $("#search");
const sort = $("#sort");
const filters = [...document.querySelectorAll(".filters button")];
const editDialog = $("#edit-dialog");
const removeDialog = $("#remove-dialog");
const editForm = $("#edit-form");
const removeForm = $("#remove-form");
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium" });
const svgNS = "http://www.w3.org/2000/svg";
const iconPaths = {
  edit: "M4 16.5 15.6 5a2.4 2.4 0 0 1 3.4 3.4L7.4 20H4v-3.5ZM14.3 6.3l3.4 3.4",
  remove: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7",
};
let items = [];
let type = "all";
let editing;
let removing;
let toastTimer;
let changedSinceLoading = false;

async function request(command, data = {}) {
  const response = await chrome.runtime.sendMessage({ type: `favorites-${command}`, ...data });
  if (!response?.ok) throw new Error(response?.error || "暂时无法读取收藏，请刷新页面后重试");
  return response.data;
}

function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function svg(tag, attributes) {
  const node = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function actionButton(symbol, label, item, action) {
  const button = element("button", "icon-button");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", `${label}：${item.title}`);
  const graphic = svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
  graphic.append(svg("path", { d: iconPaths[symbol] }));
  button.append(graphic);
  button.addEventListener("click", () => action(item));
  return button;
}

function card(item) {
  const article = element("article", "card");
  const cover = element("div", "cover");
  cover.dataset.type = item.type;
  const graphic = svg("svg", { viewBox: "0 0 400 144", preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true" });
  graphic.append(svg("use", { href: `assets/favorite-covers.svg#${item.type}` }));
  cover.append(graphic, element("span", "type-chip", FAVORITE_TYPES[item.type]));
  const body = element("div", "card-body");
  const host = new URL(item.url).hostname.replace(/^www\./, "");
  const domain = element("p", "card-domain", host);
  domain.title = host;
  const title = element("h3");
  const link = element("a", "", item.title);
  link.href = item.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  title.append(link);
  body.append(domain, title);
  const detail = item.note || item.description;
  if (detail) {
    const description = element("p", "card-description", detail);
    description.title = detail;
    body.append(description);
  }
  const footer = element("div", "card-footer");
  const date = element("time", "", dateFormat.format(item.createdAt));
  date.dateTime = new Date(item.createdAt).toISOString();
  const actions = element("div", "card-actions");
  actions.append(actionButton("edit", "编辑收藏", item, openEdit),
    actionButton("remove", "移除收藏", item, openRemove));
  footer.append(date, actions);
  article.append(cover, body, footer);
  return article;
}

function render() {
  const counts = { all: items.length, article: 0, video: 0, webpage: 0 };
  for (const item of items) counts[item.type]++;
  for (const button of filters) {
    button.setAttribute("aria-pressed", String(type === button.dataset.type));
    button.querySelector("span").textContent = counts[button.dataset.type];
  }
  const visible = findFavorites(items, { query: search.value, type, order: sort.value });
  grid.replaceChildren(...visible.map(card));
  $("#result-count").textContent = `显示 ${visible.length} 条收藏`;
  $("#empty").hidden = visible.length > 0;
  if (!visible.length) {
    const emptyLibrary = items.length === 0;
    $("#empty-title").textContent = emptyLibrary ? "还没有收藏" : "没有找到匹配的收藏";
    $("#empty-detail").textContent = emptyLibrary
      ? "浏览网页时点击工具栏里的 WorkTab 图标收藏，也可以直接粘贴网址。"
      : "试试其他关键词，或查看全部收藏。";
    $("#empty-action").textContent = emptyLibrary ? "添加第一条收藏" : "清除筛选";
  }
}

function notify(text) {
  clearTimeout(toastTimer);
  $("#message").textContent = text;
  toastTimer = setTimeout(() => { $("#message").textContent = ""; }, 4200);
}

function openEdit(item) {
  editing = item;
  editForm.reset();
  if (item) {
    for (const key of ["title", "url", "type", "note"]) editForm.elements.namedItem(key).value = item[key];
  }
  $("#edit-title").textContent = item ? "编辑收藏" : "添加收藏";
  editForm.querySelector(".dialog-error").textContent = "";
  editDialog.showModal();
  editForm.elements.namedItem(item ? "title" : "url").focus();
}

function openRemove(item) {
  removing = item;
  $("#remove-detail").textContent = `「${item.title}」将从收藏夹移除。`;
  removeForm.querySelector(".dialog-error").textContent = "";
  removeDialog.showModal();
}

function bindDialog(dialog, form, action) {
  const submit = form.querySelector('[type="submit"]');
  for (const close of form.querySelectorAll(".close"))
    close.addEventListener("click", () => { if (!submit.disabled) dialog.close(); });
  dialog.addEventListener("cancel", event => { if (submit.disabled) event.preventDefault(); });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    const error = form.querySelector(".dialog-error");
    error.textContent = "";
    try {
      await action();
      dialog.close();
      if (document.activeElement === document.body) $("#add-favorite").focus();
    } catch (failure) {
      error.textContent = failure.message;
    } finally {
      submit.disabled = false;
    }
  });
}

$("#add-favorite").addEventListener("click", () => openEdit());
$("#empty-action").addEventListener("click", () => {
  if (!items.length) openEdit();
  else { search.value = ""; type = "all"; render(); search.focus(); }
});
for (const filter of filters) filter.addEventListener("click", () => { type = filter.dataset.type; render(); });
search.addEventListener("input", render);
sort.addEventListener("change", render);

bindDialog(editDialog, editForm, async () => {
  const value = Object.fromEntries(new FormData(editForm));
  const update = editing
    ? { id: editing.id, ...Object.fromEntries(Object.entries(value).filter(([key, entry]) => entry !== editing[key])) }
    : value;
  if (editing && Object.keys(update).length === 1) return;
  const { existing } = await request("save", { value: update });
  notify(existing ? "该网址已经收藏" : "收藏已保存");
});
bindDialog(removeDialog, removeForm, async () => {
  await request("remove", { id: removing.id });
  notify("收藏已移除");
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[FAVORITES_KEY]) return;
  changedSinceLoading = true;
  items = changes[FAVORITES_KEY].newValue ?? [];
  render();
});
try {
  const result = await request("list");
  if (!changedSinceLoading) {
    items = result.items;
    render();
  }
} catch (error) {
  $("#result-count").textContent = error.message;
}
