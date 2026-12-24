export function activeFolder(doc, id) {
  return doc.folders?.find((item) => item.id === id && !item.deleted);
}

export function folderMembers(doc, id) {
  return doc.shortcuts
    .filter((item) => !item.deleted && item.folderId === id)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

function member(doc, id) {
  const item = doc.shortcuts.find((item) => item.id === id && !item.deleted);
  if (!item) throw new Error("分组成员不存在或已删除");
  return item;
}

function lastOrder(doc) {
  return Math.max(0, ...[...doc.shortcuts, ...doc.widgets, ...doc.folders]
    .filter((item) => !item.deleted).map((item) => item.order));
}

export function checkCategory(doc, id) {
  if (!doc.categories.some((item) => item.id === id && !item.deleted))
    throw new Error("目标分类不存在");
}

function assign(doc, item, folder, now) {
  const previous = activeFolder(doc, item.folderId);
  item.categoryId = folder?.categoryId ?? previous?.categoryId ?? item.categoryId;
  addMembership(item, item.categoryId);
  item.folderId = folder?.id ?? "";
  item.order = folder
    ? Math.max(0, ...folderMembers(doc, folder.id).filter((entry) => entry.id !== item.id).map((entry) => entry.order)) + 1
    : lastOrder(doc) + 1;
  item.updatedAt = now;
}

export function applyFolderOperation(doc, operation, now) {
  if (operation.type === "set-folder") {
    const item = member(doc, operation.id);
    if (typeof operation.folderId !== "string") throw new Error("分组 ID 格式不正确");
    const folder = activeFolder(doc, operation.folderId);
    if (operation.folderId && !folder) throw new Error("分组不存在或已删除");
    if (item.folderId !== operation.folderId) assign(doc, item, folder, now);
    return;
  }
  if (operation.type === "dissolve-folder") {
    const folder = activeFolder(doc, operation.id);
    if (!folder) throw new Error("分组不存在或已删除");
    for (const item of folderMembers(doc, folder.id)) assign(doc, item, null, now);
    doc.folders = doc.folders.filter((item) => item.id !== folder.id)
      .concat({ id: folder.id, updatedAt: now, deleted: true });
    return;
  }
  const value = operation.value;
  if (!value || !Array.isArray(value.memberIds) || value.memberIds.length > 5000)
    throw new Error("分组成员格式不正确");
  if (new Set(value.memberIds).size !== value.memberIds.length) throw new Error("分组成员重复");
  if (doc.folders.some((item) => item.id === value.id && item.deleted))
    throw new Error("分组已解散，请重新创建分组");
  checkCategory(doc, value.categoryId);
  const members = value.memberIds.map((id) => member(doc, id));
  const previous = activeFolder(doc, value.id);
  const folder = {
    id: value.id, name: value.name, categoryId: value.categoryId,
    order: previous?.order ?? value.order ?? lastOrder(doc) + 1,
    pinned: value.pinned ?? previous?.pinned ?? false, updatedAt: now, deleted: false,
  };
  doc.folders = doc.folders.filter((item) => item.id !== folder.id).concat(folder);
  // 修改成员时只更新后台最新记录的归属字段，避免覆盖网站名称或图标。
  const selected = new Set(value.memberIds);
  for (const item of folderMembers(doc, folder.id)) {
    if (!selected.has(item.id)) assign(doc, item, null, now);
  }
  for (const item of members) {
    if (item.folderId !== folder.id) assign(doc, item, folder, now);
    else if (item.categoryId !== folder.categoryId) {
      item.categoryId = folder.categoryId;
      addMembership(item, folder.categoryId);
      item.updatedAt = now;
    }
  }
}
import { addMembership } from "./category-data.js";

