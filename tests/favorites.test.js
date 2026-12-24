import assert from "node:assert/strict";
import test from "node:test";
import {
  findFavorites, inferFavoriteType, removeFavorite, saveFavorite,
  mergeFavoritesDocuments, validateFavoritesDocument,
} from "../extension/favorites-data.js";

const add = (items, value, id = "a", now = 100) =>
  saveFavorite(items, value, { newId: () => id, now });

test("收藏保留视频的查询参数和锚点，重复收藏不覆盖已编辑资料", () => {
  const url = "https://www.youtube.com/watch?v=id&t=84#part";
  const { items, item } = add([], { url, title: "  原始   标题 " });
  assert.equal(item.url, url);
  assert.equal(item.type, "video");
  assert.equal(item.title, "原始 标题");
  const revised = add(items, { ...item, title: "新的标题", note: "下周再看" });
  const duplicate = add(revised.items, { url, title: "网站标题" }, "b", 500);
  assert.equal(duplicate.existing, true);
  assert.equal(duplicate.item.title, "新的标题");
  assert.equal(duplicate.item.createdAt, 100);
  const another = add(duplicate.items, { url: "https://www.youtube.com/watch?v=id&t=90#part" }, "b");
  assert.equal(another.items.length, 2);
});

test("拒绝不安全的网址、重复编辑地址和已经移除的收藏", () => {
  for (const url of ["javascript:alert(1)", "file:///docs/a", "https://name:pass@example.org/"])
    assert.throws(() => add([], { url }), /网址/);
  const original = add([], { url: "https://example.org/" });
  const both = add(original.items, { url: "https://example.net/" }, "b");
  assert.throws(() => add(both.items, { ...both.item, url: original.item.url }), /已经收藏/);
  const remaining = removeFavorite(both.items, "b");
  assert.deepEqual(remaining, original.items);
  assert.throws(() => add(remaining, both.item), /已被移除/);
});

test("根据网页元数据和网址识别内容，未知地址退回普通网页", () => {
  assert.equal(inferFavoriteType("https://example.org/story", { ogType: "article" }), "article");
  assert.equal(inferFavoriteType("https://example.org/watch", { ogType: "video.other" }), "video");
  assert.equal(inferFavoriteType("https://vimeo.com/1234567"), "video");
  assert.equal(inferFavoriteType("https://www.bilibili.com/video/BV12345"), "video");
  assert.equal(inferFavoriteType("https://example.org/blog/hello"), "article");
  assert.equal(inferFavoriteType("https://youtube.com.fake.org/watch"), "webpage");
  assert.equal(inferFavoriteType("https://www.youtube.com/"), "webpage");
});

test("按类型、关键词和收藏时间查询卡片", () => {
  const a = add([], { url: "https://example.org/blog/my-story", note: "嵌入式 设计" });
  const b = add(a.items, { url: "https://youtu.be/1234", title: "设计视频", description: "架构讲解" }, "b", 200);
  assert.deepEqual(findFavorites(b.items, { query: "设计 EXAMPLE.ORG" }).map(item => item.id), ["a"]);
  assert.deepEqual(findFavorites(b.items, { query: "架构", type: "video" }).map(item => item.id), ["b"]);
  assert.deepEqual(findFavorites(b.items).map(item => item.id), ["b", "a"]);
  assert.deepEqual(findFavorites(b.items, { order: "oldest" }).map(item => item.id), ["a", "b"]);
});

test("独立编辑只更新改动字段，改网址后不沿用旧网页摘要", () => {
  const original = add([], { url: "https://example.org/blog/a", title: "原始标题", description: "旧摘要" });
  const updated = add(original.items, { id: "a", title: "新标题" });
  const updatedAgain = add(updated.items, { id: "a", note: "新备注" });
  assert.equal(updatedAgain.item.title, "新标题");
  assert.equal(updatedAgain.item.description, "旧摘要");
  const moved = add(updatedAgain.items, { id: "a", url: "https://youtu.be/new" });
  assert.equal(moved.item.description, "");
  assert.equal(moved.item.note, "新备注");
  assert.equal(moved.item.type, "video");
});

test("同一网址按修改时间收敛，同时间删除优先，较新收藏可重新加入", () => {
  const { item } = add([], { url: "https://example.org/blog/a#part" });
  const document = record => validateFavoritesDocument({ version: 1, records: [record] });
  const active = document({ ...item, updatedAt: 110 });
  const removed = document({ url: item.url, updatedAt: 110, deleted: true });
  assert.deepEqual(mergeFavoritesDocuments(active, removed), removed);
  assert.deepEqual(mergeFavoritesDocuments(removed, active), removed);
  const restored = document({ ...item, title: "重新加入", updatedAt: 111 });
  assert.deepEqual(mergeFavoritesDocuments(removed, restored), restored);
  const different = document({ ...item, url: "https://example.org/blog/a#other", updatedAt: 120 });
  assert.equal(mergeFavoritesDocuments(restored, different).records.length, 2);
});
