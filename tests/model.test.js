import test from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultDocument,
  mergeDocuments,
  validateDocument,
  applyOperation,
  searchTarget,
} from "../extension/model.js";
import { iconText, textForeground } from "../extension/icon-data.js";
import { orderedItems } from "../extension/workspace-data.js";

const link = (id, updatedAt, extra = {}) => ({
  id,
  updatedAt,
  deleted: false,
  name: id,
  url: "https://example.com/",
  categoryId: "work",
  color: "#2563eb",
  icon: "",
  pinned: false,
  order: 1,
  ...extra,
});
function documentWith(shortcuts = []) {
  return { ...createDefaultDocument(), shortcuts };
}

test("旧文档补齐内置组件且网站固定状态保留", () => {
  const old = documentWith([link("a", 1, { pinned: true })]);
  delete old.widgets;
  const migrated = validateDocument(old);
  assert.equal(migrated.widgets.length, 4);
  assert.equal(migrated.shortcuts[0].pinned, true);
  assert.ok(migrated.widgets.every((item) => item.updatedAt === 0));
  assert.ok(migrated.widgets.every((item) => item.categoryId === "home"));
});

test("组件支持主页归属，工作分组仅显示明确归属该分组的组件", () => {
  const doc = createDefaultDocument();
  assert.ok(doc.widgets.every((item) => item.categoryId === "home"));
  assert.equal(orderedItems(doc, "work").filter((item) => item.collection === "widgets").length, 0);
  const work = applyOperation(doc, {
    type: "move-item", collection: "widgets", id: "widget-calendar", categoryId: "work",
  });
  assert.equal(orderedItems(work, "work").filter((item) => item.collection === "widgets").length, 1);
  const home = applyOperation(work, {
    type: "move-item", collection: "widgets", id: "widget-calendar", categoryId: "home",
  });
  assert.equal(home.widgets.find((item) => item.id === "widget-calendar").categoryId, "home");
  assert.equal(orderedItems(home, "work").filter((item) => item.collection === "widgets").length, 0);
  assert.deepEqual(mergeDocuments(work, home), home);
  const homeShortcut = applyOperation(doc, {
    type: "move-item", collection: "shortcuts", id: doc.shortcuts[0].id, categoryId: "home",
  });
  assert.equal(homeShortcut.shortcuts.find(item => item.id === doc.shortcuts[0].id).categoryId, "home");
});

test("旧版默认组件迁到主页，已修改的组件分类保持原归属", () => {
  const doc = createDefaultDocument();
  for (const item of doc.widgets) item.categoryId = "work";
  doc.widgets.find((item) => item.type === "calendar").updatedAt = 1;
  const migrated = validateDocument(doc);
  assert.equal(migrated.widgets.find((item) => item.type === "calendar").categoryId, "work");
  assert.ok(migrated.widgets.filter((item) => item.type !== "calendar").every((item) => item.categoryId === "home"));
});

test("组件和网站可混排移动及改分类，不覆盖最新网站字段", () => {
  const doc = documentWith([
    link("a", 1, { name: "最新名称" }),
    link("b", 2, { order: 2 }),
  ]);
  const moved = applyOperation(doc, {
    type: "move-item",
    collection: "widgets",
    id: "widget-calendar",
    categoryId: "work",
    target: { collection: "shortcuts", id: "a" },
    after: true,
  });
  const calendar = moved.widgets.find((item) => item.id === "widget-calendar");
  assert.ok(
    calendar.order > moved.shortcuts[0].order &&
      calendar.order < moved.shortcuts[1].order,
  );
  const category = applyOperation(moved, {
    type: "move-item",
    collection: "shortcuts",
    id: "a",
    categoryId: "tools",
  });
  assert.equal(
    category.shortcuts.find((item) => item.id === "a").name,
    "最新名称",
  );
  assert.equal(
    category.shortcuts.find((item) => item.id === "a").categoryId,
    "tools",
  );
  assert.throws(
    () =>
      applyOperation(doc, {
        type: "move-item",
        collection: "widgets",
        id: "widget-calendar",
        categoryId: "missing",
      }),
    /分类/,
  );
});

test("组件可固定、删除、恢复与云合并，删除不因旧数据复活", () => {
  const doc = createDefaultDocument();
  const pinned = applyOperation(doc, {
    type: "set-pinned",
    collection: "widgets",
    id: "widget-todo",
    pinned: true,
  });
  assert.equal(
    pinned.widgets.find((item) => item.id === "widget-todo").pinned,
    true,
  );
  const removed = applyOperation(pinned, {
    type: "delete",
    collection: "widgets",
    id: "widget-todo",
  });
  assert.equal(
    mergeDocuments(removed, doc).widgets.find(
      (item) => item.id === "widget-todo",
    ).deleted,
    true,
  );
  const seed = doc.widgets.find((item) => item.id === "widget-todo");
  const restored = applyOperation(removed, {
    type: "upsert",
    collection: "widgets",
    value: seed,
  });
  assert.equal(
    restored.widgets.find((item) => item.id === "widget-todo").deleted,
    false,
  );
});

test("Dock 固定操作只更新最新条目状态，并可随合并同步", () => {
  const before = documentWith([
    link("a", 5, { name: "最新名称", icon: "star", iconType: "system" }),
  ]);
  const added = applyOperation(before, {
    type: "set-pinned",
    id: "a",
    pinned: true,
  });
  const item = added.shortcuts[0];
  assert.equal(item.pinned, true);
  assert.equal(item.name, "最新名称");
  assert.equal(item.icon, "star");
  assert.ok(item.updatedAt > 5);
  const removed = applyOperation(added, {
    type: "set-pinned",
    id: "a",
    pinned: false,
  });
  assert.equal(removed.shortcuts[0].deleted, false);
  assert.equal(removed.shortcuts[0].pinned, false);
  assert.equal(mergeDocuments(added, removed).shortcuts[0].pinned, false);
});

test("Dock 无变化不改时间，缺失或删除条目不能复活，拒绝非法固定状态", () => {
  const before = documentWith([
    link("a", 5),
    { id: "gone", updatedAt: 6, deleted: true },
  ]);
  assert.deepEqual(
    applyOperation(before, { type: "set-pinned", id: "a", pinned: false }),
    validateDocument(before),
  );
  for (const id of ["missing", "gone"])
    assert.throws(
      () => applyOperation(before, { type: "set-pinned", id, pinned: true }),
      /不存在|删除/,
    );
  assert.throws(
    () =>
      applyOperation(before, { type: "set-pinned", id: "a", pinned: "true" }),
    /固定状态/,
  );
});

test("独立设备的快捷方式修改都保留", () => {
  const merged = mergeDocuments(
    documentWith([link("a", 1)]),
    documentWith([link("b", 2)]),
  );
  assert.deepEqual(
    merged.shortcuts.map((item) => item.id),
    ["a", "b"],
  );
});
test("删除记录胜过较旧的条目，不会复活", () => {
  const merged = mergeDocuments(
    documentWith([link("a", 1)]),
    documentWith([{ id: "a", updatedAt: 2, deleted: true }]),
  );
  assert.equal(merged.shortcuts[0].deleted, true);
});
test("合并顺序与重复合并不会改变结果", () => {
  const a = documentWith([link("a", 5, { name: "甲" })]);
  const b = documentWith([link("a", 5, { name: "乙" })]);
  assert.deepEqual(mergeDocuments(a, b), mergeDocuments(b, a));
  assert.deepEqual(mergeDocuments(a, a), validateDocument(a));
});
test("导入拒绝恶意链接、重复 ID 和非法背景", () => {
  assert.throws(
    () =>
      validateDocument(
        documentWith([link("a", 1, { url: "javascript:alert(1)" })]),
      ),
    /网址/,
  );
  assert.throws(
    () => validateDocument(documentWith([link("a", 1), link("a", 2)])),
    /重复/,
  );
  const doc = documentWith();
  doc.settings.customBackground = 'data:image/svg+xml,<svg onload="alert(1)"/>';
  assert.throws(() => validateDocument(doc), /背景/);
});
test("校验会去掉不属于同步协议的敏感字段", () => {
  const doc = documentWith();
  doc.password = "secret";
  doc.settings.password = "secret";
  assert.ok(!JSON.stringify(validateDocument(doc)).includes("secret"));
});
test("同一设备修改时间单调递增且删除会留下记录", () => {
  const initial = documentWith([link("a", Date.now() + 1000)]);
  const updated = applyOperation(initial, {
    type: "upsert",
    collection: "shortcuts",
    value: link("a", 1, { name: "新名称" }),
  });
  assert.ok(updated.shortcuts[0].updatedAt > initial.shortcuts[0].updatedAt);
  const removed = applyOperation(updated, {
    type: "delete",
    collection: "shortcuts",
    id: "a",
  });
  assert.equal(removed.shortcuts[0].deleted, true);
});
test("替换导入保留缺失条目的删除记录", () => {
  const initial = documentWith([link("a", 1)]);
  const imported = applyOperation(initial, {
    type: "import",
    document: documentWith([link("b", 2)]),
  });
  assert.equal(
    imported.shortcuts.find((item) => item.id === "a").deleted,
    true,
  );
  assert.equal(
    imported.shortcuts.find((item) => item.id === "b").deleted,
    false,
  );
});
test("搜索识别网址并正确编码普通查询", () => {
  assert.equal(
    searchTarget("example.com/docs", "baidu"),
    "https://example.com/docs",
  );
  assert.match(
    searchTarget("中文 搜索", "google"),
    /^https:\/\/www.google.com\/search\?q=%/,
  );
  assert.throws(() => searchTarget("javascript:alert(1)", "baidu"), /网址/);
});

test("拒绝异常远期时间戳，避免云文件锁死本地修改", () => {
  const doc = documentWith();
  doc.settings.updatedAt = Number.MAX_SAFE_INTEGER - 1;
  assert.throws(() => validateDocument(doc), /修改时间/);
  doc.settings.updatedAt = Date.now() + 48 * 60 * 60 * 1000;
  assert.throws(() => validateDocument(doc), /修改时间/);
});

test("旧快捷方式会推导图标类型并兼容旧备份", () => {
  const result = validateDocument(
    documentWith([link("a", 1), link("b", 1, { icon: "globe" })]),
  );
  assert.equal(result.shortcuts[0].iconType, "text");
  assert.equal(result.shortcuts[1].iconType, "system");
  assert.equal(result.shortcuts[0].iconImage, "");
  assert.equal(result.shortcuts[0].iconTransparent, false);
});

test("透明图标背景保留原颜色和图片，并通过修改与合并同步", () => {
  const image = "data:image/png;base64,iVBORw0KGgo=";
  const updated = applyOperation(documentWith(), {
    type: "upsert", collection: "shortcuts",
    value: link("transparent", 0, {
      iconType: "upload", iconImage: image, iconTransparent: true,
    }),
  });
  const item = mergeDocuments(documentWith(), updated).shortcuts[0];
  assert.equal(item.iconTransparent, true);
  assert.equal(item.color, "#2563eb");
  assert.equal(item.iconImage, image);
  for (const iconTransparent of ["true", null, 1])
    assert.throws(() => validateDocument(documentWith([link("bad", 0, { iconTransparent })])), /透明|背景/);
});
test("图片图标经过校验后在操作、导出与合并中保留", () => {
  const image = "data:image/png;base64,iVBORw0KGgo=";
  const doc = applyOperation(documentWith(), {
    type: "upsert",
    collection: "shortcuts",
    value: link("image", 0, { iconType: "upload", iconImage: image }),
  });
  assert.equal(
    mergeDocuments(documentWith(), doc).shortcuts[0].iconImage,
    image,
  );
  assert.equal(validateDocument(doc).shortcuts[0].iconType, "upload");
});
test("拒绝外链图标、SVG 数据与超大图标，并清理非图片类型的图片字段", () => {
  for (const iconImage of [
    "https://example.com/icon.png",
    "data:image/svg+xml;base64,PHN2Zy8+",
    "data:image/png;base64," + "A".repeat(100001),
  ]) {
    assert.throws(
      () =>
        validateDocument(
          documentWith([link("a", 1, { iconType: "website", iconImage })]),
        ),
      /图标/,
    );
  }
  assert.equal(
    validateDocument(
      documentWith([link("a", 1, { iconType: "text", iconImage: "secret" })]),
    ).shortcuts[0].iconImage,
    "",
  );
});
test("文字图标按 Unicode 字符截取，自动计算可读的前景色", () => {
  assert.equal(iconText("🚀工具箱"), "🚀工");
  assert.equal(iconText(" github "), "GI");
  assert.equal(textForeground("#ffffff"), "#27313e");
  assert.equal(textForeground("#000000"), "#ffffff");
  assert.equal(textForeground("#999999"), "#27313e");
});
