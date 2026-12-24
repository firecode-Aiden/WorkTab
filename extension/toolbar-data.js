import { applyOperation, safeUrl, validateDocument } from "./model.js";
import { fallbackCategory, memberships } from "./category-data.js";
import { orderedItems } from "./workspace-data.js";

export function tabDetails(tab) {
  if (!tab?.url) throw new Error("无法读取当前页面，请重新点击插件图标");
  let url;
  try { url = safeUrl(tab.url); }
  catch { throw new Error("当前页面无法添加，只支持 HTTP/HTTPS 网页"); }
  const name = (tab.title?.trim() || new URL(url).hostname).slice(0, 60);
  return { name, url };
}

export function saveTabShortcut(document, value) {
  const doc = validateDocument(document);
  const url = safeUrl(value.url);
  const categoryIds = value.categoryIds ?? [fallbackCategory(doc).id];
  if (!Array.isArray(categoryIds) || !categoryIds.length || categoryIds.length > 200)
    throw new Error("请至少选择一个有效分类");
  if (categoryIds.some(id => !doc.categories.some(item => item.id === id && !item.deleted)))
    throw new Error("所选分类已不存在，请重新打开弹窗选择分类");
  const existing = doc.shortcuts.find(item => !item.deleted && item.url === url);
  if (existing) {
    // 网页悬浮入口只在首次添加时使用默认分类；弹窗仍可主动补充分类。
    if (value.categoryIds === undefined) return { document, id: existing.id, existing: true };
    const combined = [...new Set([...memberships(existing), ...categoryIds])];
    const updated = combined.length === memberships(existing).length ? doc : applyOperation(doc, {
      type: "upsert", collection: "shortcuts", value: { ...existing, categoryIds: combined },
    });
    return { document: updated, id: existing.id, existing: true };
  }
  const id = crypto.randomUUID();
  const updated = applyOperation(doc, {
    type: "upsert", collection: "shortcuts", value: {
      id, name: value.name.trim(), url, categoryId: categoryIds[0], categoryIds,
      folderId: "", pinned: false, color: "#4479ff", icon: "",
      iconType: value.iconImage ? "website" : "text", iconImage: value.iconImage || "",
      iconTransparent: Boolean(value.iconImage),
      order: Math.max(0, ...orderedItems(doc, null).map(item => item.order)) + 1,
    },
  });
  return { document: updated, id, existing: false };
}
