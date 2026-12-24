import { activeFolder } from "./folder-data.js";
import { memberships } from "./category-data.js";

export const WIDGETS = [
  { type: "calendar", name: "日历", icon: "book", color: "#ff6578", span: 4 },
  { type: "todo", name: "待办", icon: "todo", color: "#6488f4", span: 2 },
  { type: "stock", name: "股票", icon: "sparkles", color: "#f58a66", span: 2 },
  { type: "manage", name: "快捷管理", icon: "star", color: "#68b66c", span: 2 },
  { type: "weather", name: "天气", icon: "cloud", color: "#68baf3", span: 4 },
];

export function createDefaultWidgets() {
  return WIDGETS.filter(item => item.type !== "weather").map((item, index) => ({
    id: "widget-" + item.type,
    type: item.type,
    categoryId: "home",
    order: index - 4,
    pinned: false,
    updatedAt: 0,
    deleted: false,
  }));
}

export function orderedItems(doc, category = "home") {
  return [
    ...doc.shortcuts.filter((item) => {
      const folder = activeFolder(doc, item.folderId);
      return !folder || (category !== null && folder.categoryId !== category);
    })
      .map((item) => ({ ...item, collection: "shortcuts" })),
    ...doc.widgets.map((item) => ({ ...item, collection: "widgets" })),
    ...(doc.folders ?? []).map((item) => ({ ...item, collection: "folders" })),
  ]
    .filter(
      (item) =>
        !item.deleted && (category === null || (item.collection === "shortcuts" ? memberships(item).includes(category) : item.categoryId === category)),
    )
    .sort(
      (a, b) =>
        a.order - b.order ||
        a.collection.localeCompare(b.collection) ||
        a.id.localeCompare(b.id),
    );
}
