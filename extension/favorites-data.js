export const FAVORITES_KEY = "favorites";
export const FAVORITE_TYPES = Object.freeze({ article: "文章", video: "视频", webpage: "网页" });
const MAX_SYNC_BYTES = 3_000_000;

function text(value, limit) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
}

export function favoriteUrl(value) {
  const input = String(value ?? "").trim();
  let url;
  try { url = new URL(input); } catch { throw new Error("请输入完整的 HTTP 或 HTTPS 网址"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new Error("网址只支持 HTTP/HTTPS，且不能包含账号密码");
  if (url.href.length > 2048) throw new Error("网址不能超过 2048 个字符");
  return url.href;
}

export function inferFavoriteType(value, metadata = {}) {
  const url = new URL(value);
  const path = url.pathname.toLowerCase();
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const ogType = String(metadata.ogType ?? "").toLowerCase();
  if (/^video(?:[.:]|$)/.test(ogType) || metadata.video === true ||
      (host === "youtube.com" || host.endsWith(".youtube.com")) && /^\/(?:watch|shorts\/|live\/|embed\/)/.test(path) ||
      host === "youtu.be" && path.length > 1 ||
      (host === "bilibili.com" || host.endsWith(".bilibili.com")) && /^\/(?:video\/|bangumi\/play\/)/.test(path) ||
      host === "vimeo.com" && /^\/\d+/.test(path)) return "video";
  if (/^article(?:[.:]|$)/.test(ogType) || metadata.article === true ||
      /\/(?:blog|articles?|posts?)\/[^/]/.test(path)) return "article";
  return "webpage";
}

export function saveFavorite(items, value, { newId = () => crypto.randomUUID(), now = Date.now() } = {}) {
  const index = value.id ? items.findIndex(item => item.id === value.id) : -1;
  if (value.id && index < 0) throw new Error("这条收藏已被移除");
  const prior = items[index];
  const url = favoriteUrl(value.url ?? prior?.url);
  const duplicate = items.find(item => item.url === url && item.id !== value.id);
  if (duplicate) {
    if (value.id) throw new Error("该网址已经收藏");
    return { items, item: duplicate, existing: true };
  }
  if (index < 0 && items.length >= 1500) throw new Error("收藏已达 1500 条，请移除不再需要的条目");
  const samePage = prior?.url === url;
  const selectedType = value.type ?? (samePage ? prior.type : "");
  const type = Object.hasOwn(FAVORITE_TYPES, selectedType) ? selectedType : inferFavoriteType(url, value.metadata);
  const item = {
    id: prior?.id ?? newId(),
    url,
    type,
    title: text(value.title ?? prior?.title, 160) || new URL(url).hostname,
    description: text(samePage ? prior.description : value.description, 280),
    note: text(value.note ?? prior?.note, 300),
    createdAt: prior?.createdAt ?? now,
  };
  const next = items.slice();
  if (prior) next[index] = item;
  else next.push(item);
  if (new TextEncoder().encode(JSON.stringify(next)).length > 2_500_000)
    throw new Error("收藏占用空间已达上限，请移除不再需要的条目");
  return { items: next, item, existing: false };
}

export function removeFavorite(items, id) {
  return items.filter(item => item.id !== id);
}

function validTime(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > Date.now() + 86_400_000)
    throw new Error("收藏时间无效，请检查设备时间");
  return value;
}

export function validateFavoritesDocument(document) {
  if (document?.version !== 1 || !Array.isArray(document.records) || document.records.length > 10_000)
    throw new Error("收藏数据版本、格式或数量不正确");
  const urls = new Set();
  const records = document.records.map(item => {
    const url = favoriteUrl(item?.url);
    if (urls.has(url)) throw new Error("收藏数据中有重复网址");
    urls.add(url);
    const updatedAt = validTime(item.updatedAt);
    if (item.deleted === true) return { url, updatedAt, deleted: true };
    const { type, title, description, note } = item;
    if (!Object.hasOwn(FAVORITE_TYPES, type) ||
        [[title, 160], [description, 280], [note, 300]].some(([value, limit]) =>
          typeof value !== "string" || value.length > limit) || !title.trim())
      throw new Error("收藏资料格式不正确");
    return { url, updatedAt, type, title, description, note, createdAt: validTime(item.createdAt) };
  }).sort((a, b) => a.url < b.url ? -1 : a.url > b.url ? 1 : 0);
  const result = { version: 1, records };
  if (new TextEncoder().encode(JSON.stringify(result)).length > MAX_SYNC_BYTES)
    throw new Error("收藏同步数据超过 3 MB");
  return result;
}

function isNewerFavorite(candidate, prior) {
  if (candidate.updatedAt !== prior.updatedAt) return candidate.updatedAt > prior.updatedAt;
  if (Boolean(candidate.deleted) !== Boolean(prior.deleted)) return candidate.deleted === true;
  return JSON.stringify(candidate) > JSON.stringify(prior);
}

export function mergeFavoritesDocuments(local, remote) {
  const records = new Map(local.records.map(item => [item.url, item]));
  for (const item of remote.records) {
    const prior = records.get(item.url);
    if (!prior || isNewerFavorite(item, prior)) records.set(item.url, item);
  }
  return validateFavoritesDocument({ version: 1, records: [...records.values()] });
}

export function findFavorites(items, { query = "", type = "all", order = "newest" } = {}) {
  const words = query.normalize("NFKC").toLowerCase().trim().split(/\s+/).filter(Boolean);
  return items.filter(item => {
    if (type !== "all" && item.type !== type) return false;
    if (!words.length) return true;
    const searchable = [item.title, item.url, item.note, item.description]
      .join(" ").normalize("NFKC").toLowerCase();
    return words.every(word => searchable.includes(word));
  }).sort((a, b) => order === "oldest"
    ? a.createdAt - b.createdAt
    : b.createdAt - a.createdAt);
}
