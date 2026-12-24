// 只在一次扩展 GET 期间观察它自己的跳转，不读取网页请求或响应正文。
export function watchDownload(url) {
  const event = globalThis.chrome?.webRequest?.onBeforeRedirect;
  const targets = [];
  if (!event) return { targets, dispose() {} };
  const urls = new Set([url]);
  const listener = details => {
    if (details.method !== "GET" || !urls.has(details.url)) return;
    if (details.initiator !== `chrome-extension://${chrome.runtime.id}`) return;
    try {
      const target = new URL(details.redirectUrl);
      if (!["http:", "https:"].includes(target.protocol) || target.username || target.password) return;
      urls.add(target.href);
      if (!targets.includes(target.origin)) targets.push(target.origin);
    } catch { /* 无效跳转由 fetch 返回错误 */ }
  };
  event.addListener(listener, { urls: ["http://*/*", "https://*/*"], types: ["xmlhttprequest"] });
  return { targets, dispose() { event.removeListener(listener); } };
}
