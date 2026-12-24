import {
  createDefaultDocument,
  applyOperation,
  mergeDocuments,
  validateDocument,
} from "./model.js";
import {
  normalizeConfig,
  syncDocument,
  testConnection,
  permissionOrigin,
} from "./webdav.js";
import { fetchSiteIcon } from "./site-icons.js";
import { createWeatherService } from "./weather-data.js";
import { tabDetails, saveTabShortcut } from "./toolbar-data.js";
import { handleTranslation, initializeTranslation, pageToolsTab } from "./translation-background.js";
import { createFavoritesService } from "./favorites-background.js";

const weather = createWeatherService({
  storage: chrome.storage.local,
  hasPermission: origin => chrome.permissions.contains({ origins: [origin] }),
});

const EMPTY_CONFIG = { url: "", username: "", password: "", enabled: false };
let writes = Promise.resolve();
let syncing = null;
let syncController = null;
let configEpoch = 0;
const favorites = createFavoritesService({ serial, scheduleChanges });

// 所有本地写入串行执行，跨标签页与同步返回都经过同一队列。
function serial(action) {
  const next = writes.then(action);
  writes = next.catch(() => {});
  return next;
}

async function readState() {
  const stored = await chrome.storage.local.get([
    "document",
    "webdav",
    "syncStatus",
  ]);
  return {
    document: stored.document
      ? validateDocument(stored.document)
      : createDefaultDocument(),
    webdav: stored.webdav || { ...EMPTY_CONFIG },
    syncStatus: stored.syncStatus || {
      phase: "idle",
      lastSuccess: 0,
      error: "",
    },
  };
}

async function scheduleChanges() {
  const { webdav } = await chrome.storage.local.get("webdav");
  if (webdav?.enabled && webdav.url)
    await chrome.alarms.create("worktab-change", { when: Date.now() + 5000 });
}

async function runSync() {
  if (syncing) return syncing;
  const epoch = configEpoch;
  const controller = new AbortController();
  syncController = controller;
  syncing = (async () => {
    const { webdav, syncStatus } = await serial(readState);
    if (!webdav.url) throw new Error("请先配置并保存 WebDAV");
    await chrome.storage.local.set({
      syncStatus: { ...syncStatus, phase: "syncing", error: "" },
    });
    try {
      const result = await syncDocument(
        webdav,
        () => serial(async () => (await readState()).document),
        controller.signal,
      );
      await serial(async () => {
        if (epoch !== configEpoch) return;
        const latest = (await readState()).document;
        const merged = mergeDocuments(latest, result.document);
        await chrome.storage.local.set({ document: merged });
        if (JSON.stringify(merged) !== JSON.stringify(result.document))
          await scheduleChanges();
      });
      let favoritesProtected;
      try {
        favoritesProtected = await favorites.sync(webdav, controller.signal);
      } catch (error) {
        const failure = new Error(`收藏夹同步失败：${error.message}`);
        failure.needsPermission = error.needsPermission;
        throw failure;
      }
      await serial(async () => {
        if (epoch !== configEpoch) return;
        await chrome.storage.local.set({
          syncStatus: {
            phase: "success",
            lastSuccess: Date.now(),
            error: "",
            protectedWrite: result.protectedWrite && favoritesProtected,
          },
        });
      });
      return result;
    } catch (error) {
      if (epoch === configEpoch)
        await chrome.storage.local.set({
          syncStatus: { ...syncStatus, phase: "error", error: error.message, needsPermission: error.needsPermission || "" },
        });
      throw error;
    }
  })().finally(() => {
    syncing = null;
    syncController = null;
  });
  return syncing;
}

async function readTabIconLinks(tabId, url) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({
        url: location.href,
        icons: [...document.querySelectorAll('link[rel~="icon" i], link[rel="apple-touch-icon" i], link[rel="apple-touch-icon-precomposed" i]')]
          .filter(link => link.hasAttribute("href")).slice(0, 5).map(link => link.href),
      }),
    });
    return result?.url === url ? result.icons : [];
  } catch {
    return [];
  }
}

function persistTabShortcut(value) {
  return serial(async () => {
    const state = await readState();
    const result = saveTabShortcut(state.document, value);
    if (result.document !== state.document) {
      await chrome.storage.local.set({ document: result.document });
      await scheduleChanges();
    }
    return { id: result.id, existing: result.existing };
  });
}

async function handlePageSave(type, sender) {
  // 仅以浏览器提供的标签页和地址为准，不接受网页传入的保存数据。
  const tab = await pageToolsTab(sender);
  if (type === "page-tools-save-favorite") {
    const { existing } = await favorites.handle({ type: "favorites-save-tab", tabId: tab.id, url: tab.url });
    return { existing };
  }
  const { existing } = await persistTabShortcut(tabDetails(tab));
  return { existing };
}

async function handle(message) {
  if (message.type.startsWith("favorites-")) {
    const result = await favorites.handle(message);
    if (message.type === "favorites-list") {
      const { webdav } = await chrome.storage.local.get("webdav");
      if (webdav?.enabled && webdav.url) runSync().catch(() => {});
    }
    return result;
  }
  switch (message.type) {
    case "fetch-tab-icon": {
      const tab = await chrome.tabs.get(message.tabId);
      const { url } = tabDetails(tab);
      if (url !== message.url) throw new Error("当前网页已变化，请重新打开弹窗");
      const origin = new URL(url).origin;
      const icons = await readTabIconLinks(tab.id, url);
      return fetchSiteIcon(url, target => new URL(target).origin === origin ||
        chrome.permissions.contains({ origins: [permissionOrigin(target)] }),
        message.excluded, tab.favIconUrl, icons);
    }
    case "save-tab-shortcut":
      return persistTabShortcut(message.value);
    case "weather-search":
      return weather.search(message.query);
    case "weather-forecast":
      return weather.forecast(message.location, message.force === true);
    case "fetch-icon":
      return fetchSiteIcon(
        message.url,
        (url) =>
          chrome.permissions.contains({ origins: [permissionOrigin(url)] }),
        message.excluded,
      );
    case "state":
      return serial(readState);
    case "open": {
      const state = await serial(readState);
      if (state.webdav.enabled && state.webdav.url) runSync().catch(() => {});
      return state;
    }
    case "mutate":
      return serial(async () => {
        const state = await readState();
        const document = applyOperation(state.document, message.operation);
        await chrome.storage.local.set({ document });
        await scheduleChanges();
        return { document };
      });
    case "configure": {
      const config = message.config.url.trim()
        ? normalizeConfig(message.config)
        : { ...EMPTY_CONFIG };
      if (config.url) {
        const allowed = await chrome.permissions.contains({
          origins: [permissionOrigin(config.url)],
        });
        if (!allowed) throw new Error("请允许扩展访问 WebDAV 服务器");
      }
      configEpoch++;
      syncController?.abort();
      await serial(async () => {
        await chrome.storage.local.set({
          webdav: config,
          syncStatus: { phase: "idle", lastSuccess: 0, error: "" },
        });
        await chrome.alarms.clear("worktab-change");
        if (config.enabled)
          await chrome.alarms.create("worktab-periodic", {
            periodInMinutes: 1,
          });
        else await chrome.alarms.clear("worktab-periodic");
        await scheduleChanges();
      });
      return { webdav: config };
    }
    case "test": {
      const state = await serial(readState);
      if (!state.webdav.url) throw new Error("请先保存 WebDAV 配置");
      await testConnection(state.webdav);
      return {};
    }
    case "sync":
      await runSync();
      return serial(readState);
    default:
      throw new Error("操作不支持");
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || typeof message?.type !== "string") return false;
  const extensionPage = sender.url?.startsWith(chrome.runtime.getURL(""));
  const translation = message.type.startsWith("translation-");
  const pageSave = message.type === "page-tools-save-favorite" || message.type === "page-tools-save-shortcut";
  if (!extensionPage && !translation && !pageSave) return false;
  let task;
  if (translation) task = handleTranslation(message, sender, extensionPage);
  else if (pageSave) task = handlePageSave(message.type, sender);
  else task = handle(message);
  task.then(
    (data) => respond({ ok: true, data }),
    (error) => respond({ ok: false, error: error.message }),
  );
  return true;
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!["worktab-change", "worktab-periodic"].includes(alarm.name)) return;
  const { webdav } = await serial(readState);
  if (webdav.enabled && webdav.url) runSync().catch(() => {});
});

async function initialize() {
  const state = await serial(readState);
  if (state.webdav.enabled)
    await chrome.alarms.create("worktab-periodic", { periodInMinutes: 1 });
  await initializeTranslation();
}
chrome.runtime.onInstalled.addListener(() => initialize().catch(console.error));
chrome.runtime.onStartup.addListener(() => initialize().catch(console.error));
