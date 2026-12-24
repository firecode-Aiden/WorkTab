import {
  DEFAULT_TRANSLATION_CONFIG,
  RetryableTranslationError,
  TRANSLATION_HOSTS,
  normalizeTranslationConfig,
  requestTranslations,
  translationOrigin,
} from "./translation-api.js";

const SCRIPT_ID = "worktab-webpage-translation";
const STORAGE_KEY = "translationConfig";
const MAX_RETRIES = 3;
const MAX_RETRY_DELAY = 20000;
const pending = new Map();
const trustedStorage = chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
let settingsQueue = Promise.resolve();

function serializeSettings(action) {
  const next = settingsQueue.then(action);
  settingsQueue = next.catch(() => {});
  return next;
}

async function loadConfig() {
  await trustedStorage;
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const config = stored[STORAGE_KEY] || DEFAULT_TRANSLATION_CONFIG;
  // 升级时，原先启用了翻译的用户继续看到悬浮入口。
  return { ...config, widgetEnabled: config.widgetEnabled ?? config.enabled };
}

async function setRegistration(enabled) {
  const scripts = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (enabled && !scripts.length) {
    await chrome.scripting.registerContentScripts([{
      id: SCRIPT_ID,
      matches: TRANSLATION_HOSTS,
      js: ["translation-content.js"],
      css: ["translation-content.css"],
      runAt: "document_idle",
    }]);
  } else if (!enabled && scripts.length) {
    await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
  }
}

export function initializeTranslation() {
  return serializeSettings(async () => {
    const config = await loadConfig();
    // Chrome 会按用户当前站点授权决定是否注入注册的脚本。
    await setRegistration(config.widgetEnabled);
  });
}

function hasOrigin(origin) {
  return chrome.permissions.contains({ origins: [origin] });
}

function pageSenderOrigin(sender) {
  if (!Number.isInteger(sender.tab?.id) || !sender.documentId || sender.frameId !== 0 ||
      !/^https?:\/\//.test(sender.url ?? ""))
    throw new Error("当前网页不支持 WorkTab 网页工具");
  return translationOrigin(sender.url);
}

export async function pageToolsTab(sender) {
  const origin = pageSenderOrigin(sender);
  const { widgetEnabled } = await loadConfig();
  if (sender.documentLifecycle !== "active" || !widgetEnabled || !await hasOrigin(origin))
    throw new Error("当前网页无法使用 WorkTab 网页工具");
  const tab = await chrome.tabs.get(sender.tab.id);
  if (tab.url !== sender.url) throw new Error("当前网页已变化，请刷新后重试");
  return tab;
}

async function requireOrigin(endpoint) {
  if (!await hasOrigin(translationOrigin(endpoint))) throw new Error("请在翻译设置中允许访问模型服务");
}

async function notifyOpenPages() {
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id !== undefined)
      void chrome.tabs.sendMessage(tab.id, { type: "translation-refresh" }, { frameId: 0 }).catch(() => {});
  }
}

chrome.permissions.onRemoved.addListener(({ origins }) => {
  if (!origins?.length) return;
  for (const job of pending.values()) {
    const required = [job.pageOrigin, job.apiOrigin].filter(Boolean);
    void Promise.all(required.map(hasOrigin)).then(allowed => {
      if (allowed.includes(false)) job.controller.abort();
    }).catch(() => job.controller.abort());
  }
  void notifyOpenPages().catch(() => {});
});

async function saveConfig(value) {
  const config = {
    ...normalizeTranslationConfig(value),
    widgetEnabled: value.widgetEnabled === true,
  };
  if (config.widgetEnabled) {
    if (!await chrome.permissions.contains({ origins: TRANSLATION_HOSTS }))
      throw new Error("请允许 WorkTab 访问普通网页后再启用悬浮工具");
    if (config.enabled) await requireOrigin(config.endpoint);
  }
  const prior = await loadConfig();
  await setRegistration(config.widgetEnabled);
  const changed = Object.keys(config).some(key => prior[key] !== config[key]);
  if (!changed && prior.revision) return config;
  await chrome.storage.local.set({ [STORAGE_KEY]: { ...config, revision: crypto.randomUUID() } });
  for (const job of pending.values()) job.controller.abort();
  await notifyOpenPages();
  return config;
}

function waitForRetry(ms, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

async function translateBatch(message, sender, pageOrigin) {
  const { documentId } = sender;
  if (typeof message.jobId !== "string" || !/^[0-9a-f]{32}$/.test(message.jobId))
    throw new Error("翻译请求无效");
  if (pending.has(documentId)) throw new Error("当前网页正在处理上一批文本，请稍后继续");
  const job = { id: message.jobId, pageOrigin, controller: new AbortController() };
  const { signal } = job.controller;
  pending.set(documentId, job);
  try {
    const config = await loadConfig();
    if (!config.widgetEnabled || !config.enabled || !config.revision || config.revision !== message.revision)
      throw new Error("网页翻译设置已变化，请重新开始");
    job.apiOrigin = translationOrigin(config.endpoint);
    for (let attempt = 0; ; attempt++) {
      const [pageAllowed, apiAllowed] = await Promise.all([pageOrigin, job.apiOrigin].map(hasOrigin));
      if (!pageAllowed) throw new Error("WorkTab 已失去当前网页的访问权限");
      if (!apiAllowed) throw new Error("请在翻译设置中允许访问模型服务");
      signal.throwIfAborted();
      try {
        return { texts: await requestTranslations(config, message.texts, { signal }) };
      } catch (error) {
        if (signal.aborted || !(error instanceof RetryableTranslationError)) throw error;
        if (attempt === MAX_RETRIES) throw new Error(`${error.message}（已自动重试 ${MAX_RETRIES} 次）`);
        // 服务要求等待更久时让用户稍后继续，避免提前反复请求。
        if (error.retryAfterMs > MAX_RETRY_DELAY) throw error;
        void chrome.tabs.sendMessage(sender.tab.id, {
          type: "translation-retry", jobId: job.id, retry: attempt + 1, maxRetries: MAX_RETRIES,
        }, { documentId }).catch(() => {});
        await waitForRetry(Math.max(500 * 2 ** attempt, error.retryAfterMs), signal);
      }
    }
  } finally {
    if (pending.get(documentId) === job) pending.delete(documentId);
  }
}

export async function handleTranslation(message, sender, extensionPage) {
  if (extensionPage) {
    switch (message.type) {
      case "translation-config": {
        const { revision, ...config } = await loadConfig();
        return config;
      }
      case "translation-save":
        return serializeSettings(() => saveConfig(message.config));
      case "translation-test": {
        const config = normalizeTranslationConfig(message.config);
        if (!config.endpoint) throw new Error("请输入模型 API 地址和模型名称");
        await requireOrigin(config.endpoint);
        const [sample] = await requestTranslations(config, ["Hello, world!"]);
        return { sample };
      }
      default:
        throw new Error("操作不支持");
    }
  }

  const pageOrigin = pageSenderOrigin(sender);
  switch (message.type) {
    case "translation-status": {
      const { enabled, widgetEnabled, endpoint, language, revision } = await loadConfig();
      const available = widgetEnabled && await hasOrigin(pageOrigin);
      const translationEnabled = available && enabled && await hasOrigin(translationOrigin(endpoint));
      return { available, enabled: translationEnabled, language, revision };
    }
    case "translation-open-settings":
      await pageToolsTab(sender);
      await chrome.tabs.create({ url: chrome.runtime.getURL("newtab.html?settings=translation") });
      return {};
    case "translation-batch":
      return translateBatch(message, sender, pageOrigin);
    case "translation-cancel": {
      const job = pending.get(sender.documentId);
      if (job?.id === message.jobId) {
        pending.delete(sender.documentId);
        job.controller.abort();
      }
      return {};
    }
    default:
      throw new Error("操作不支持");
  }
}
