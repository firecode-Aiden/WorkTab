import { safeUrl, validateDocument, mergeDocuments } from "./model.js";
import { validateFavoritesDocument, mergeFavoritesDocuments } from "./favorites-data.js";
import { watchDownload } from "./webdav-download.js";

const FILE_NAME = "worktab-sync.json";
const FAVORITES_FILE = "worktab-favorites.json";
const MAX_BYTES = 6000000;
const TRANSFER_TIMEOUT_MS = 60000;
const CONNECTION_TIMEOUT_MS = 15000;

export function permissionOrigin(url) {
  const parsed = new URL(url);
  // Chrome 主机匹配规则以主机为单位，不能按端口限制。
  return `${parsed.protocol}//${parsed.hostname}/*`;
}

export function normalizeConfig(input) {
  const url = new URL(safeUrl(input.url));
  if (url.search || url.hash)
    throw new Error("WebDAV 目录地址不能包含查询参数或锚点");
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  const username = input.username ?? "";
  const password = input.password ?? "";
  if (
    typeof username !== "string" ||
    username.includes(":") ||
    username.length > 300 ||
    typeof password !== "string" ||
    password.length > 1000
  )
    throw new Error("账号密码格式不正确");
  return { url: url.href, username, password, enabled: input.enabled === true };
}

function authorization(config) {
  const bytes = new TextEncoder().encode(
    `${config.username}:${config.password}`,
  );
  return (
    "Basic " +
    btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))
  );
}

function httpError(status) {
  const messages = {
    401: "WebDAV 账号或密码错误，请检查是否需要应用专用密码",
    403: "WebDAV 服务器拒绝访问，请检查目录的读写权限",
    404: "WebDAV 目录不存在，请先在服务器创建目录并检查地址",
    405: "服务器不支持此 WebDAV 操作，请检查 WebDAV 地址",
    413: "同步数据超过服务器允许大小，请换用较小的背景图片",
    429: "WebDAV 请求过于频繁，请稍后重试",
    507: "WebDAV 服务器存储空间不足",
  };
  return new Error(
    messages[status] || `WebDAV 服务器请求失败（HTTP ${status}）`,
  );
}

function operationName(method) {
  if (method === "GET") return "读取同步文件（GET）";
  if (method === "PUT") return "上传同步文件（PUT）";
  return "测试 WebDAV 目录（PROPFIND）";
}

function requestFailure(error, method, signal) {
  const operation = operationName(method);
  if (signal?.aborted) return new Error("同步已取消");
  const timeout = method === "PROPFIND" ? CONNECTION_TIMEOUT_MS : TRANSFER_TIMEOUT_MS;
  if (["TimeoutError", "AbortError"].includes(error.name))
    return new Error(`${operation}超时（${timeout / 1000} 秒），请检查云盘文件读写速度或稍后重试`);
  const hint = method === "GET"
    ? "请检查文件下载服务、下载跳转、网络及证书"
    : "请检查网络、证书及最终 WebDAV 地址，目录和上传请求不支持跳转";
  return new Error(`${operation}失败：${hint}；本地数据已保留`);
}

async function request(config, url, method, headers = {}, body, signal) {
  const timeout = method === "PROPFIND" ? CONNECTION_TIMEOUT_MS : TRANSFER_TIMEOUT_MS;
  const download = method === "GET" ? watchDownload(url) : null;
  try {
    return await fetch(url, {
      method,
      headers: { Authorization: authorization(config), ...headers },
      body,
      cache: "no-store",
      // 云盘网页登录 Cookie 会使部分服务器将 GET 改为目录查询。
      // WebDAV 仅使用配置中的 Basic Authorization。
      credentials: "omit",
      // 下载可能跳转到云盘的签名地址。跨源跳转的 Authorization 由
      // 浏览器移除；PUT 始终写入原 DAV 地址，不能跟随下载跳转。
      redirect: method === "GET" ? "follow" : "error",
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeout)])
        : AbortSignal.timeout(timeout),
    });
  } catch (error) {
    if (!signal?.aborted && error.name === "TypeError" && globalThis.chrome?.permissions) {
      for (const target of download?.targets ?? []) {
        const origin = permissionOrigin(target);
        if (await chrome.permissions.contains({ origins: [origin] })) continue;
        const failure = new Error(`读取同步文件（GET）失败：下载跳转到 ${new URL(target).hostname}，请允许访问下载服务器后重试；本地数据已保留`);
        failure.needsPermission = origin;
        throw failure;
      }
    }
    throw requestFailure(error, method, signal);
  } finally {
    download?.dispose();
  }
}

async function readDocument(response, signal, fileName = FILE_NAME, validate = validateDocument) {
  if (Number(response.headers.get("Content-Length")) > MAX_BYTES)
    throw new Error("远端数据文件过大");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.length;
      if (bytes > MAX_BYTES) {
        await reader.cancel();
        throw new Error("远端数据文件过大");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    if (/^\s*<\?xml\b/i.test(text) || /^\s*<(?:[\w.-]+:)?multistatus\b/i.test(text))
      throw new Error(`服务器返回了 XML 目录或错误信息，而非 ${fileName} 的 JSON 内容；请检查 WebDAV 地址及文件下载接口`);
    if (/^\s*</.test(text))
      throw new Error(`服务器返回了网页或 XML，而非 ${fileName} 的 JSON 内容；请确认使用 WebDAV 目录地址而非登录页面`);
    return validate(JSON.parse(text));
  } catch (error) {
    if (signal?.aborted || ["TimeoutError", "AbortError", "TypeError"].includes(error.name))
      throw requestFailure(error, "GET", signal);
    throw new Error(
      `远端数据无效，已保留本地数据且未覆盖云文件：${error.message}`,
    );
  } finally {
    reader.releaseLock();
  }
}

export async function testConnection(input, signal) {
  const config = normalizeConfig(input);
  const response = await request(
    config,
    config.url,
    "PROPFIND",
    { Depth: "0" },
    undefined,
    signal,
  );
  if (response.ok) {
    await response.body?.cancel();
    return;
  }
  await response.body?.cancel();
  if (![405, 501].includes(response.status)) throw httpError(response.status);
  const file = await request(
    config,
    new URL(FILE_NAME, config.url).href,
    "GET",
    {},
    undefined,
    signal,
  );
  if (!file.ok) {
    await file.body?.cancel();
    if (file.redirected && file.status === 404)
      throw new Error("读取同步文件（GET）失败：下载跳转后的文件不存在或链接已过期，本地和云端文件未覆盖");
    throw httpError(file.status);
  }
  await readDocument(file, signal);
}

export function syncDocument(input, getLocal, signal) {
  return syncFile(input, getLocal, signal, FILE_NAME, validateDocument, mergeDocuments);
}

export function syncFavoritesDocument(input, getLocal, signal) {
  return syncFile(input, getLocal, signal, FAVORITES_FILE, validateFavoritesDocument,
    mergeFavoritesDocuments, document => document.records.length === 0);
}

async function syncFile(input, getLocal, signal, fileName, validate, merge, isEmpty = () => false) {
  const config = normalizeConfig(input);
  const url = new URL(fileName, config.url).href;
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await request(config, url, "GET", {}, undefined, signal);
    if (response.redirected && response.status === 404) {
      await response.body?.cancel();
      throw new Error("读取同步文件（GET）失败：下载跳转后的文件不存在或链接已过期，本地和云端文件未覆盖");
    }
    if (!response.ok && response.status !== 404) {
      await response.body?.cancel();
      throw new Error(`${operationName("GET")}失败：${httpError(response.status).message}`);
    }
    const exists = response.status !== 404;
    // 跳转响应的 ETag 属于下载端，不能拿来校验原 DAV 文件。
    const rawEtag = response.redirected ? null : response.headers.get("ETag");
    const etag = rawEtag && !rawEtag.startsWith("W/") ? rawEtag : null;
    let remote;
    if (exists) remote = await readDocument(response, signal, fileName, validate);
    else await response.body?.cancel();
    const local = validate(await getLocal());
    const document = exists ? merge(local, remote) : local;
    const protectedWrite = !exists || Boolean(etag);
    if (exists ? JSON.stringify(document) === JSON.stringify(remote) : isEmpty(document))
      return { document, protectedWrite };
    const conditions = exists
      ? etag
        ? { "If-Match": etag }
        : {}
      : { "If-None-Match": "*" };
    const put = await request(
      config,
      url,
      "PUT",
      { "Content-Type": "application/json; charset=utf-8", ...conditions },
      JSON.stringify(document),
      signal,
    );
    await put.body?.cancel();
    if (put.status === 412) continue;
    if (!put.ok) throw new Error(`${operationName("PUT")}失败：${httpError(put.status).message}`);
    return { document, protectedWrite };
  }
  throw new Error("多设备写入冲突，请稍后再同步；本地修改已保留");
}
