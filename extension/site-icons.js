import { safeUrl } from "./model.js";

function decodeAttribute(value) {
  return value.replace(
    /&(?:amp|quot|apos|lt|gt|#\d+|#x[0-9a-f]+);/gi,
    (entity) => {
      const entities = {
        "&amp;": "&",
        "&quot;": '"',
        "&apos;": "'",
        "&lt;": "<",
        "&gt;": ">",
      };
      if (entities[entity.toLowerCase()]) return entities[entity.toLowerCase()];
      const hex = entity[2].toLowerCase() === "x";
      const number = parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
      return number <= 0x10ffff ? String.fromCodePoint(number) : "";
    },
  );
}

function attributes(tag) {
  const result = {};
  for (const match of tag.matchAll(
    /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
  )) {
    result[match[1].toLowerCase()] = decodeAttribute(
      match[2] ?? match[3] ?? match[4],
    );
  }
  return result;
}

export function extractIconCandidates(html, pageUrl) {
  let base = pageUrl;
  const baseTag = html.match(/<base\b[^>]*>/i)?.[0];
  if (baseTag) {
    try {
      base = safeUrl(new URL(attributes(baseTag).href, pageUrl).href);
    } catch {
      /* 使用原地址 */
    }
  }
  const candidates = [];
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = attributes(tag[0]);
    const rel = (attrs.rel || "").toLowerCase().split(/\s+/);
    if (
      !rel.some((value) =>
        ["icon", "apple-touch-icon", "apple-touch-icon-precomposed"].includes(
          value,
        ),
      )
    )
      continue;
    if (!attrs.href) continue;
    try {
      const candidate = safeUrl(new URL(attrs.href, base).href);
      candidates.push(candidate);
    } catch {
      /* 不采纳不安全的图标地址 */
    }
    if (candidates.length === 5) break;
  }
  candidates.push(new URL("/favicon.ico", pageUrl).href);
  return [...new Set(candidates)];
}

async function limitedBody(response, limit) {
  if (!response.body) throw new Error("响应内容为空");
  if (Number(response.headers.get("Content-Length")) > limit) {
    await response.body.cancel();
    throw new Error("网站图标或页面过大");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        throw new Error("网站图标或页面过大");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

async function get(url) {
  return fetch(url, {
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(8000),
  });
}

function base64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 16384)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  return btoa(binary);
}

export async function fetchSiteIcon(input, canAccess, excluded = [], preferred = "", declaredIcons) {
  const url = safeUrl(input);
  if (!(await canAccess(url))) throw new Error("请先允许访问目标网站的权限");
  let preferredUrl;
  try { if (preferred) preferredUrl = safeUrl(preferred); }
  catch { /* 浏览器内部或 data 图标地址不进入网络请求 */ }
  if (preferredUrl && preferredUrl !== url && !excluded.includes(preferredUrl)) {
    const result = await downloadIcon(preferredUrl, canAccess);
    if (result) return result;
  }
  const fallback = new URL("/favicon.ico", url).href;
  let candidates = [fallback];
  if (declaredIcons) {
    const declared = [];
    for (const icon of declaredIcons) {
      try { declared.push(safeUrl(icon)); } catch { /* 忽略不支持的图标地址 */ }
    }
    candidates = [...new Set([...declared, fallback])];
  } else {
    try {
      const page = await get(url);
      if (page.ok)
        candidates = extractIconCandidates(
          new TextDecoder().decode(await limitedBody(page, 750000)),
          url,
        );
      else await page.body?.cancel();
    } catch {
      /* 手动使用网址查找图标时，页面读取失败仍然尝试站点默认图标 */
    }
  }
  for (const candidate of candidates) {
    if (candidate === url || candidate === preferredUrl || excluded.includes(candidate)) continue;
    const result = await downloadIcon(candidate, canAccess);
    if (result) return result;
  }
  throw new Error("没有获取到可用的网站图标，请上传图片或使用系统/文字图标");
}

async function downloadIcon(candidate, canAccess) {
  if (!(await canAccess(candidate)))
    return { needsPermission: new URL(candidate).origin + "/" };
  try {
    const image = await get(candidate);
    if (!image.ok) {
      await image.body?.cancel();
      return null;
    }
    const mime = (image.headers.get("Content-Type") || "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (![
      "image/png", "image/svg+xml", "image/jpeg", "image/webp", "image/gif",
      "image/x-icon", "image/vnd.microsoft.icon", "application/octet-stream",
    ].includes(mime)) {
      await image.body?.cancel();
      return null;
    }
    const bytes = await limitedBody(image, 1000000);
    if (!bytes.length) return null;
    return { base64: base64(bytes), mime, source: candidate };
  } catch {
    /* 按声明顺序继续尝试候选图标 */
  }
  return null;
}
