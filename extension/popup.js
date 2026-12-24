import { tabDetails } from "./toolbar-data.js";
import { fallbackCategory } from "./category-data.js";
import { iconText } from "./icon-data.js";
import { rasterizeIcon } from "./icon-image.js";
import { permissionOrigin } from "./webdav.js";

const $ = selector => document.querySelector(selector);
const form = $("#shortcut-form");
const favoriteButton = $("#save-favorite");
let tab;
let details;
let iconImage = "";
let permissionHost = "";
let saved = false;

function favoriteSaved() {
  favoriteButton.querySelector("span").textContent = "已收藏此网页";
  favoriteButton.dataset.saved = "true";
  favoriteButton.disabled = true;
}

async function request(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || "后台暂时不可用，请重新打开弹窗");
  return response.data;
}

function status(text, type = "") {
  $("#form-status").textContent = text;
  $("#form-status").className = type;
}

function renderIcon() {
  const preview = $("#icon-preview");
  preview.classList.toggle("transparent", Boolean(iconImage));
  if (iconImage) {
    const image = document.createElement("img");
    image.src = iconImage;
    image.alt = "网站图标";
    preview.replaceChildren(image);
  } else preview.textContent = iconText($("#page-title").value);
}

async function loadIcon() {
  $("#grant-icon-host").hidden = true;
  $("#icon-status").textContent = "正在获取网站图标，可先使用文字图标保存…";
  const excluded = [];
  try {
    for (let attempt = 0; attempt < 7; attempt++) {
      const result = await request({ type: "fetch-tab-icon", tabId: tab.id, url: details.url, excluded });
      if (saved) return;
      if (result.needsPermission) {
        permissionHost = result.needsPermission;
        $("#grant-icon-host").hidden = false;
        $("#icon-status").textContent = `图标位于 ${new URL(permissionHost).hostname}，可授权重试或使用文字图标。`;
        return;
      }
      try {
        const bytes = Uint8Array.from(atob(result.base64), character => character.charCodeAt(0));
        const image = await rasterizeIcon(new Blob([bytes], { type: result.mime }));
        if (saved) return;
        iconImage = image;
        permissionHost = "";
        renderIcon();
        $("#icon-status").textContent = "网站图标已获取";
        return;
      } catch { excluded.push(result.source); }
    }
    throw new Error("没有可用的图标");
  } catch {
    if (!saved) $("#icon-status").textContent = "未获取到图标，将使用文字图标，仍可直接添加。";
  }
}

async function initialize() {
  try {
    const [tabs, state] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }), request({ type: "state" }),
    ]);
    tab = tabs[0];
    details = tabDetails(tab);
    favoriteButton.disabled = false;
    void request({ type: "favorites-status", url: details.url })
      .then(result => { if (result.existing) favoriteSaved(); }).catch(() => {});
    $("#page-title").value = details.name;
    $("#page-title").disabled = false;
    $("#page-url").value = details.url;
    const preferred = fallbackCategory(state.document).id;
    const categories = state.document.categories.filter(item => !item.deleted)
      .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    $("#categories").replaceChildren(...categories.map(item => {
      const label = document.createElement("label");
      label.className = "category";
      label.title = item.name;
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.name = "categoryIds";
      checkbox.value = item.id;
      checkbox.checked = item.id === preferred;
      const name = document.createElement("span");
      name.textContent = item.name;
      label.append(checkbox, name);
      return label;
    }));
    renderIcon();
    $("#save-shortcut").disabled = false;
    await loadIcon();
  } catch (error) {
    $("#icon-status").textContent = "可点击下方按钮打开 WorkTab。";
    status(error.message, "error");
  }
}

$("#page-title").addEventListener("input", renderIcon);
favoriteButton.addEventListener("click", async () => {
  if (!details || favoriteButton.disabled) return;
  favoriteButton.disabled = true;
  $("#favorite-status").textContent = "正在收藏…";
  try {
    const result = await request({ type: "favorites-save-tab", tabId: tab.id, url: details.url });
    favoriteSaved();
    $("#favorite-status").textContent = result.existing ? "此网页已经在收藏夹中" : "已添加到我的收藏";
  } catch (error) {
    $("#favorite-status").textContent = error.message;
    favoriteButton.disabled = favoriteButton.dataset.saved === "true";
  }
});
$("#grant-icon-host").addEventListener("click", async () => {
  const button = $("#grant-icon-host");
  button.disabled = true;
  try {
    // 权限申请直接由用户点击触发，不在自动获取时弹出权限对话框。
    const granted = await chrome.permissions.request({ origins: [permissionOrigin(permissionHost)] });
    if (saved) return;
    if (granted) await loadIcon();
    else $("#icon-status").textContent = "未获得访问权限，将使用文字图标。";
  } catch {
    if (!saved) $("#icon-status").textContent = "图标授权失败，将使用文字图标。";
  } finally { button.disabled = false; }
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!details || saved || $("#save-shortcut").disabled) return;
  const categoryIds = [...form.querySelectorAll('[name="categoryIds"]:checked')].map(input => input.value);
  if (!categoryIds.length) { status("请至少选择一个分类", "error"); return; }
  $("#save-shortcut").disabled = true;
  status("正在保存…");
  const submittedIcon = iconImage;
  try {
    const result = await request({ type: "save-tab-shortcut", value: {
      name: $("#page-title").value.trim(), url: details.url, categoryIds, iconImage: submittedIcon,
    } });
    saved = true;
    iconImage = submittedIcon;
    renderIcon();
    status(result.existing ? "已补充所选分类，未重复添加" : "快捷方式已添加", "success");
    if (!iconImage) $("#icon-status").textContent = "已保留原图标或使用文字图标，可在 WorkTab 中编辑。";
    $("#save-shortcut").textContent = "已保存";
    $("#grant-icon-host").hidden = true;
    for (const input of form.querySelectorAll("input")) input.disabled = true;
  } catch (error) {
    status(error.message, "error");
    $("#save-shortcut").disabled = false;
  }
});

for (const [id, page] of [["open-worktab", "newtab.html"], ["open-favorites", "favorites.html"]]) {
  $(`#${id}`).addEventListener("click", async () => {
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL(page) });
      window.close();
    } catch (error) { status(error.message, "error"); }
  });
}

initialize();
