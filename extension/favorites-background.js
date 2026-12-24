import {
  FAVORITES_KEY, favoriteUrl, saveFavorite, validateFavoritesDocument, mergeFavoritesDocuments,
} from "./favorites-data.js";
import { syncFavoritesDocument } from "./webdav.js";

const REMOVALS = "favoriteRemovals";

async function readLocal() {
  const stored = await chrome.storage.local.get({ [FAVORITES_KEY]: [], [REMOVALS]: [] });
  const items = stored[FAVORITES_KEY];
  const document = validateFavoritesDocument({
    version: 1,
    records: [
      ...items.map(item => ({ ...item, updatedAt: item.updatedAt ?? item.createdAt })),
      ...stored[REMOVALS],
    ],
  });
  return { items, document };
}

async function writeLocal(document, knownItems) {
  const ids = new Map(knownItems.map(item => [item.url, item.id]));
  const items = [];
  const removals = [];
  for (const record of document.records) {
    if (record.deleted) removals.push(record);
    else items.push({ id: ids.get(record.url) ?? crypto.randomUUID(), ...record });
  }
  await chrome.storage.local.set({ [FAVORITES_KEY]: items, [REMOVALS]: removals });
  return items;
}

function replaceRecords(document, changes) {
  const records = new Map(document.records.map(item => [item.url, item]));
  const updatedAt = Math.max(Date.now(), 1 + Math.max(0, ...document.records.map(item => item.updatedAt)));
  for (const change of changes) records.set(change.url, { ...change, updatedAt });
  return validateFavoritesDocument({ version: 1, records: [...records.values()] });
}

function readPageMetadata() {
  const meta = key => document.querySelector(`meta[property="${key}"], meta[name="${key}"]`)?.content?.trim() || "";
  return {
    url: location.href,
    title: (meta("og:title") || document.title).slice(0, 160),
    description: (meta("description") || meta("og:description") || meta("twitter:description")).slice(0, 280),
    ogType: meta("og:type").slice(0, 60),
    video: Boolean(meta("og:video") || meta("og:video:url") || meta("twitter:player")),
    article: Boolean(document.querySelector("main article, article h1")),
  };
}

async function readTabFavorite(tabId, expectedUrl) {
  const url = favoriteUrl(expectedUrl);
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url || favoriteUrl(tab.url) !== url) throw new Error("当前网页已变化，请重新打开弹窗");
  let metadata;
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: readPageMetadata });
    if (result?.url === url) metadata = result;
  } catch {
    // 部分页面不允许注入；已有的标签页标题和网址足以收藏。
  }
  const latest = await chrome.tabs.get(tabId);
  if (!latest.url || favoriteUrl(latest.url) !== url) throw new Error("当前网页已变化，请重新打开弹窗");
  return { url, title: metadata?.title || latest.title || tab.title, description: metadata?.description, metadata };
}

export function createFavoritesService({ serial, scheduleChanges }) {
  function save(value) {
    return serial(async () => {
      const current = await readLocal();
      const { items, item, existing } = saveFavorite(current.items, value);
      if (existing) return { item, existing };
      const prior = current.items.find(favorite => favorite.id === item.id);
      const changes = [item];
      if (prior && prior.url !== item.url) changes.push({ url: prior.url, deleted: true });
      await writeLocal(replaceRecords(current.document, changes), items);
      await scheduleChanges();
      return { item, existing };
    });
  }

  return {
    async handle(message) {
      switch (message.type) {
        case "favorites-list":
          return { items: (await readLocal()).items };
        case "favorites-status": {
          const url = favoriteUrl(message.url);
          return { existing: (await readLocal()).items.some(item => item.url === url) };
        }
        case "favorites-save-tab":
          return save(await readTabFavorite(message.tabId, message.url));
        case "favorites-save":
          return save(message.value);
        case "favorites-remove":
          return serial(async () => {
            const { items, document } = await readLocal();
            const prior = items.find(item => item.id === message.id);
            if (!prior) return { items };
            const next = await writeLocal(replaceRecords(document, [{ url: prior.url, deleted: true }]), items);
            await scheduleChanges();
            return { items: next };
          });
        default:
          throw new Error("操作不支持");
      }
    },
    async sync(config, signal) {
      const result = await syncFavoritesDocument(config, () => serial(async () => (await readLocal()).document), signal);
      await serial(async () => {
        signal.throwIfAborted();
        const current = await readLocal();
        const merged = mergeFavoritesDocuments(current.document, result.document);
        const serialized = JSON.stringify(merged);
        if (serialized !== JSON.stringify(current.document)) await writeLocal(merged, current.items);
        if (serialized !== JSON.stringify(result.document)) await scheduleChanges();
      });
      return result.protectedWrite;
    },
  };
}
