import { categories, shortcuts, defaultSettings } from "./defaults.js";
import { normalizeIcon } from "./icon-data.js";
import { normalizeLocation } from "./weather-data.js";
import { memberships, addMembership, normalizeMemberships, fallbackCategory } from "./category-data.js";
import { activeFolder, folderMembers, applyFolderOperation } from "./folder-data.js";
import { createTodoLists, validateDueDate, normalizeTodoLists, applyTodoOperation } from "./todo-data.js";
import {
  WIDGETS,
  createDefaultWidgets,
  orderedItems,
} from "./workspace-data.js";

export const COLLECTIONS = ["categories", "shortcuts", "todos", "widgets", "folders", "todoLists"];
const ENGINES = {
  baidu: "https://www.baidu.com/s?wd=",
  google: "https://www.google.com/search?q=",
  bing: "https://www.bing.com/search?q=",
};

export function createDefaultDocument() {
  return {
    version: 1,
    categories: categories.map(([id, name, icon], order) => ({
      id,
      name,
      icon,
      order,
      updatedAt: 0,
      deleted: false,
    })),
    shortcuts: shortcuts.map(
      ([id, name, url, categoryId, color, icon], order) => ({
        id,
        name,
        url,
        categoryId,
        categoryIds: [...new Set(["home", categoryId])].sort(),
        color,
        icon,
        order,
        pinned: ["doubao", "kod", "chatgpt"].includes(id),
        updatedAt: 0,
        deleted: false,
      }),
    ),
    todos: [],
    todoLists: createTodoLists(),
    widgets: createDefaultWidgets(),
    folders: [],
    settings: { ...defaultSettings },
  };
}

function string(value, label, limit, allowEmpty = false) {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    (!allowEmpty && !value.trim())
  )
    throw new Error(`${label}格式不正确`);
  return value.trim();
}

function timestamp(value) {
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > Date.now() + 86400000
  )
    throw new Error("修改时间格式不正确，设备时间不能超前超过 24 小时");
  return value;
}

export function safeUrl(value) {
  const raw = string(value, "网址", 2048);
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("请输入完整的 HTTP 或 HTTPS 网址");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("网址只支持 HTTP/HTTPS，且不能包含账号密码");
  return url.href;
}

function boolean(value, label) {
  if (typeof value !== "boolean") throw new Error(`${label}格式不正确`);
  return value;
}

function validateRecord(item, collection) {
  if (!item || typeof item !== "object") throw new Error("条目格式不正确");
  const base = {
    id: string(item.id, "ID", 100),
    updatedAt: timestamp(item.updatedAt),
    deleted: boolean(item.deleted, "删除标记"),
  };
  if (
    collection === "widgets" &&
    !WIDGETS.some((widget) => base.id === "widget-" + widget.type)
  )
    throw new Error("组件 ID 不支持");
  if (base.deleted) return base;
  if (collection === "folders") {
    if (!Number.isFinite(item.order) || Math.abs(item.order) > 100000)
      throw new Error("分组排序格式不正确");
    return {
      ...base, name: string(item.name, "分组名称", 40),
      categoryId: string(item.categoryId, "所属分类", 100),
      order: item.order, pinned: boolean(item.pinned, "固定状态"),
    };
  }
  if (collection === "widgets") {
    if (base.id !== "widget-" + item.type) throw new Error("组件类型不支持");
    if (!Number.isFinite(item.order) || Math.abs(item.order) > 100000)
      throw new Error("组件排序格式不正确");
    return {
      ...base,
      type: item.type,
      // 1.3.0 的未修改默认组件误归属工作；用户修改过的归属保持不变。
      categoryId:
        base.updatedAt === 0 && item.categoryId === "work"
          ? "home"
          : string(item.categoryId, "所属分类", 100),
      order: item.order,
      pinned: boolean(item.pinned, "固定状态"),
      ...(item.type === "weather" ? { location: normalizeLocation(item.location) } : {}),
    };
  }
  if (collection === "categories") {
    const order = item.order ?? 0;
    if (!Number.isFinite(order) || Math.abs(order) > 100000)
      throw new Error("分类排序格式不正确");
    return {
      ...base,
      name: string(item.name, "分类名称", 40),
      icon: string(item.icon, "图标", 40, true),
      order,
    };
  }
  if (collection === "todoLists") {
    if (["today", "planned"].includes(base.id)) throw new Error("待办列表 ID 保留给日期视图");
    if (!Number.isFinite(item.order) || Math.abs(item.order) > 100000) throw new Error("待办列表排序格式不正确");
    return { ...base, name: string(item.name, "列表名称", 40), order: item.order };
  }
  if (collection === "todos")
    return {
      ...base,
      text: string(item.text, "待办内容", 200),
      done: boolean(item.done, "待办状态"),
      listId: string(item.listId ?? "daily", "待办列表", 100),
      dueDate: validateDueDate(item.dueDate),
    };
  if (!/^#[\da-f]{6}$/i.test(item.color)) throw new Error("图标颜色格式不正确");
  if (!Number.isFinite(item.order) || Math.abs(item.order) > 100000)
    throw new Error("排序格式不正确");
  return {
    ...base,
    name: string(item.name, "网站名称", 60),
    url: safeUrl(item.url),
    ...normalizeMemberships(item),
    folderId: string(item.folderId ?? "", "分组 ID", 100, true),
    color: item.color,
    icon: string(item.icon, "图标", 40, true),
    ...normalizeIcon(item),
    pinned: boolean(item.pinned, "固定状态"),
    order: item.order,
  };
}

function validateBackgroundAttribution(value) {
  if (value == null) return null;
  if (!value || typeof value !== 'object') throw new Error("壁纸出处格式不正确");
  const url = string(value.url, "壁纸出处链接", 2000);
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error("壁纸出处链接不正确"); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password)
    throw new Error("壁纸出处链接不支持");
  return {
    id: string(value.id, "壁纸出处标识", 200),
    title: string(value.title, "壁纸出处标题", 150),
    credit: string(value.credit, "壁纸出处说明", 500),
    url: parsed.href,
  };
}

function validateSettings(input) {
  if (!input || input.id !== "settings") throw new Error("页面设置格式不正确");
  if (!Object.hasOwn(ENGINES, input.engine)) throw new Error("搜索引擎不支持");
  if (!["coast", "dusk", "custom"].includes(input.background))
    throw new Error("背景类型不支持");
  const customBackground = string(
    input.customBackground,
    "背景图片",
    2500000,
    true,
  );
  if (
    customBackground &&
    !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(
      customBackground,
    )
  )
    throw new Error("背景图片格式不支持");
  if (input.background === "custom" && !customBackground)
    throw new Error("请先选择自定义背景图片");
  if (
    !Number.isFinite(input.overlay) ||
    input.overlay < 0 ||
    input.overlay > 65
  )
    throw new Error("背景遮罩范围不正确");
  return {
    id: "settings",
    updatedAt: timestamp(input.updatedAt),
    engine: input.engine,
    background: input.background,
    customBackground,
    backgroundAttribution: validateBackgroundAttribution(input.backgroundAttribution),
    overlay: input.overlay,
    openInNewTab: boolean(input.openInNewTab, "打开方式"),
    stockName: string(input.stockName, "行情名称", 40),
    stockCode: string(input.stockCode, "行情代码", 30, true),
    stockUrl: safeUrl(input.stockUrl),
  };
}

export function validateDocument(input) {
  if (!input || input.version !== 1)
    throw new Error("数据文件版本不支持，需要 WorkTab 版本 1 格式");
  const result = { version: 1 };
  for (const collection of COLLECTIONS) {
    let records = input[collection];
    if (!Object.hasOwn(input, collection)) {
      if (collection === "widgets") records = createDefaultWidgets();
      if (collection === "folders") records = [];
      if (collection === "todoLists") records = createTodoLists();
    }
    // 200 个用户分类之外，为旧版主页迁移和并发删除恢复各预留一个记录。
    const limit = collection === "categories" ? 202 : collection === "todoLists" ? 201 : 5000;
    if (!Array.isArray(records) || records.length > limit)
      throw new Error(`${collection} 数据格式或数量不正确`);
    if (collection === "categories" && records.filter(item => !["home", "recovered"].includes(item?.id)).length > 200)
      throw new Error("分类数量超过 200 个");
    if (collection === "todoLists" && records.filter(item => item?.id !== "todo-recovered").length > 200)
      throw new Error("待办列表数量超过 200 个");
    const ids = new Set();
    result[collection] = records
      .map((item) => {
        const normalized = validateRecord(item, collection);
        if (ids.has(normalized.id)) throw new Error("数据中有重复 ID");
        ids.add(normalized.id);
        return normalized;
      })
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  result.settings = validateSettings(input.settings);
  normalizeTodoLists(result);
  result.todoLists.sort((a, b) => a.id.localeCompare(b.id));
  // 旧版本的主页是虚拟入口，迁移为真实分类；明确的删除记录不会复活。
  if (!result.categories.some(item => item.id === "home"))
    result.categories.push({ id: "home", name: "主页", icon: "home", order: -1, updatedAt: 0, deleted: false });
  // 两端可能各自删除不同的最后两个分类，合并后建立确定的恢复分类。
  if (!result.categories.some(item => !item.deleted)) {
    const updatedAt = Math.max(...result.categories.map(item => item.updatedAt)) + 1;
    result.categories = result.categories.filter(item => item.id !== "recovered")
      .concat({ id: "recovered", name: "恢复分类", icon: "home", order: 0, updatedAt, deleted: false });
  }
  const deletedCategories = new Set(result.categories.filter(item => item.deleted).map(item => item.id));
  const fallback = fallbackCategory(result);
  if (fallback) {
    for (const item of result.shortcuts.filter(item => !item.deleted)) {
      const remaining = item.categoryIds.filter(id => !deletedCategories.has(id));
      if (remaining.length !== item.categoryIds.length) {
        item.categoryIds = remaining.length ? remaining : [fallback.id];
        if (!item.categoryIds.includes(item.categoryId)) item.categoryId = item.categoryIds[0];
      }
    }
    for (const item of [...result.widgets, ...result.folders].filter(item => !item.deleted))
      if (deletedCategories.has(item.categoryId)) item.categoryId = fallback.id;
  }
  for (const item of result.shortcuts.filter(item => !item.deleted)) {
    const folder = activeFolder(result, item.folderId);
    if (folder) addMembership(item, folder.categoryId);
  }
  result.categories.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 5500000) {
    throw new Error("数据总量超过 5.5 MB，请减少自定义图片或快捷方式后再保存");
  }
  return result;
}

function newest(a, b) {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  // 同一时刻的删除优先；其余内容按规范化字符串确定稳定结果。
  if (a.deleted !== b.deleted) return a.deleted ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

export function mergeDocuments(local, remote) {
  const a = validateDocument(local);
  const b = validateDocument(remote);
  const result = { version: 1 };
  for (const collection of COLLECTIONS) {
    const records = new Map(a[collection].map((item) => [item.id, item]));
    for (const item of b[collection])
      records.set(
        item.id,
        records.has(item.id) ? newest(records.get(item.id), item) : item,
      );
    result[collection] = [...records.values()];
  }
  result.settings = newest(a.settings, b.settings);
  return validateDocument(result);
}

export function applyOperation(document, operation) {
  const next = validateDocument(document);
  const highest = Math.max(
    next.settings.updatedAt,
    ...COLLECTIONS.flatMap((key) => next[key].map((item) => item.updatedAt)),
  );
  const now = Math.max(Date.now(), highest + 1);
  const collection = operation.collection;
  if (["save-todo", "set-todo-done", "save-todo-list", "delete-todo-list", "clear-completed-todos"].includes(operation.type)) {
    applyTodoOperation(next, operation, now);
  } else if (operation.type === "set-pinned") {
    const id = string(operation.id, "ID", 100);
    const pinned = boolean(operation.pinned, "固定状态");
    const key = operation.collection ?? "shortcuts";
    if (!["shortcuts", "widgets", "folders"].includes(key))
      throw new Error("固定对象不支持");
    const item = next[key].find((item) => item.id === id && !item.deleted);
    if (!item) throw new Error("快捷方式不存在或已删除");
    if (item.pinned === pinned) return next;
    item.pinned = pinned;
    item.updatedAt = now;
  } else if (operation.type === "move-item") {
    moveItem(next, operation, now);
  } else if (operation.type === "delete-category") {
    const id = string(operation.id, "分类 ID", 100);
    const category = next.categories.find(item => item.id === id && !item.deleted);
    if (!category) throw new Error("分类不存在或已删除");
    const fallback = fallbackCategory(next, id);
    if (!fallback) throw new Error("最后一个分类不能删除");
    for (const item of next.shortcuts)
      if (!item.deleted && memberships(item).includes(id)) {
        item.categoryIds = memberships(item).filter(value => value !== id);
        if (!item.categoryIds.length) item.categoryIds = [fallback.id];
        if (item.categoryId === id) item.categoryId = item.categoryIds[0];
        item.updatedAt = now;
      }
    for (const item of [...next.widgets, ...next.folders])
      if (!item.deleted && item.categoryId === id) { item.categoryId = fallback.id; item.updatedAt = now; }
    next.categories = next.categories.filter(item => item.id !== id)
      .concat({ id, updatedAt: now, deleted: true });
  } else if (operation.type === "add-category-membership") {
    const item = next.shortcuts.find(item => item.id === operation.id && !item.deleted);
    if (!item) throw new Error("快捷方式不存在或已删除");
    if (!next.categories.some(item => item.id === operation.categoryId && !item.deleted)) throw new Error("目标分类不存在");
    if (!memberships(item).includes(operation.categoryId)) { addMembership(item, operation.categoryId); item.updatedAt = now; }
  } else if (["save-folder", "set-folder", "dissolve-folder"].includes(operation.type)) {
    applyFolderOperation(next, operation, now);
  } else if (operation.type === "settings") {
    next.settings = {
      ...next.settings,
      ...operation.value,
      id: "settings",
      updatedAt: now,
    };
  } else if (operation.type === "import" || operation.type === "reset") {
    const incoming = validateDocument(
      operation.type === "reset" ? createDefaultDocument() : operation.document,
    );
    for (const key of COLLECTIONS) {
      const records = new Map(
        next[key].map((item) => [
          item.id,
          { id: item.id, updatedAt: now, deleted: true },
        ]),
      );
      for (const item of incoming[key])
        records.set(item.id, { ...item, updatedAt: now });
      next[key] = [...records.values()];
    }
    next.settings = { ...incoming.settings, updatedAt: now };
  } else if (COLLECTIONS.includes(collection)) {
    if (operation.type === "upsert") {
      const value = { ...operation.value, deleted: false, updatedAt: now };
      next[collection] = next[collection]
        .filter((item) => item.id !== value.id)
        .concat(value);
    } else if (operation.type === "delete") {
      const id = string(operation.id, "ID", 100);
      next[collection] = next[collection]
        .filter((item) => item.id !== id)
        .concat({ id, updatedAt: now, deleted: true });
    } else throw new Error("操作不支持");
  } else throw new Error("操作不支持");
  return validateDocument(next);
}

function moveItem(doc, operation, now) {
  if (!["shortcuts", "widgets", "folders"].includes(operation.collection))
    throw new Error("移动对象不支持");
  const item = doc[operation.collection].find(
    (item) => item.id === operation.id && !item.deleted,
  );
  if (!item) throw new Error("移动条目不存在或已删除");
  const categoryId = operation.categoryId;
  if (
    categoryId !== undefined &&
    !doc.categories.some(
      (category) => category.id === categoryId && !category.deleted,
    )
  )
    throw new Error("目标分类不存在");
  if (
    operation.target?.id === item.id &&
    operation.target.collection === operation.collection
  )
    return;
  const folder = operation.collection === "shortcuts" && activeFolder(doc, item.folderId);
  // 组内拖动只调整成员顺序；移动到侧栏分类则移出分组。
  const peers = folder && categoryId === undefined && !operation.viewCategory
    ? folderMembers(doc, folder.id).map((entry) => ({ ...entry, collection: "shortcuts" }))
    : orderedItems(doc, operation.viewCategory ?? categoryId ?? "home");
  const list = peers.filter(
    (entry) =>
      !(entry.id === item.id && entry.collection === operation.collection),
  );
  let index = list.length;
  if (operation.target) {
    index = list.findIndex(
      (entry) =>
        entry.id === operation.target.id &&
        entry.collection === operation.target.collection,
    );
    if (index < 0) throw new Error("目标条目不存在或已删除");
    if (operation.after) index++;
  }
  const previous = list[index - 1]?.order;
  const following = list[index]?.order;
  let order;
  if (previous === undefined) order = (following ?? 0) - 1;
  else if (following === undefined) order = previous + 1;
  else order = (previous + following) / 2;
  if (
    !Number.isFinite(order) ||
    Math.abs(order) > 99999 ||
    (previous !== undefined && order <= previous) ||
    (following !== undefined && order >= following)
  ) {
    list.splice(index, 0, { ...item, collection: operation.collection });
    list.forEach((entry, position) => {
      const record = doc[entry.collection].find(
        (record) => record.id === entry.id,
      );
      if (record.order !== position) {
        record.order = position;
        record.updatedAt = now;
      }
    });
    order = index;
  }
  item.order = order;
  if (categoryId !== undefined) {
    item.categoryId = categoryId;
    if (operation.collection === "shortcuts") { item.folderId = ""; item.categoryIds = [categoryId]; }
    if (operation.collection === "folders")
      for (const entry of folderMembers(doc, item.id)) {
        addMembership(entry, categoryId);
        entry.categoryId = categoryId;
        entry.updatedAt = now;
      }
  }
  item.updatedAt = now;
}

export function searchTarget(query, engine) {
  const text = query.trim();
  if (!text) throw new Error("请输入搜索内容");
  if (/^[a-z][a-z\d+.-]*:/i.test(text)) return safeUrl(text);
  if (
    /^(localhost|[\w-]+(?:\.[\w-]+)+)(:\d+)?(?:[/?#]|$)/i.test(text) &&
    !/\s/.test(text)
  )
    return safeUrl(`https://${text}`);
  return (ENGINES[engine] || ENGINES.baidu) + encodeURIComponent(text);
}
