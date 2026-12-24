const BING = 'https://www.bing.com';
const UNSPLASH = 'https://images.unsplash.com';
const MAX_IMAGE_BYTES = 25000000;
const curated = [
  ['photo-1507525428034-b723cf961d3e', '海岸漫游'],
  ['photo-1471922694854-ff1b63b20054', '日落时分'],
  ['photo-1464822759023-fed622ff2c3b', '群山之间'],
  ['photo-1470770841072-f978cf4d019e', '山湖倒影'],
  ['photo-1441974231531-c6227db76b6e', '林间光影'],
  ['photo-1501785888041-af3ef285b470', '湖畔远山'],
  ['photo-1519681393784-d120267933ba', '星空雪峰'],
  ['photo-1447752875215-b2761acb3c5d', '森林漫步'],
].map(([photo, title]) => ({
  id: `unsplash:${photo}`, title, credit: 'Unsplash',
  url: `${UNSPLASH}/${photo}`,
  image: `${UNSPLASH}/${photo}?auto=format&fit=crop&w=1920&q=85&fm=jpg`,
  thumbnail: `${UNSPLASH}/${photo}?auto=format&fit=crop&w=480&h=270&q=65&fm=jpg`,
}));

export function wallpaperOrigins(source) {
  if (source === 'bing') return [`${BING}/*`];
  if (source === 'unsplash') return [`${UNSPLASH}/*`];
  throw new Error('壁纸图源不支持');
}

export function parseBingWallpapers(payload) {
  if (!Array.isArray(payload?.images)) return [];
  const seen = new Set();
  return payload.images.slice(0, 8).flatMap(value => {
    if (!/^\/th\?id=OHR\.[A-Za-z0-9_-]+$/.test(value?.urlbase)) return [];
    const id = `bing:${value.urlbase}`;
    if (seen.has(id)) return [];
    seen.add(id);
    let url = BING;
    try {
      const link = new URL(value.copyrightlink);
      if (link.origin === BING && !link.username && !link.password) url = link.href;
    } catch { /* 缺少出处链接时使用图源首页。 */ }
    return [{
      id, title: String(value.title || '必应每日风景').slice(0, 150),
      credit: String(value.copyright || 'Bing 每日壁纸').slice(0, 500), url,
      image: `${BING}${value.urlbase}_1920x1080.jpg`,
      thumbnail: `${BING}${value.urlbase}_1920x1080.jpg&w=480&h=270&c=1`,
    }];
  });
}

export function randomWallpaper(items, currentId) {
  const choices = items.filter(item => item.id !== currentId);
  return choices.length ? choices[Math.floor(Math.random() * choices.length)] : null;
}

function imageOrigin(image) {
  let url;
  try { url = new URL(image); } catch { throw new Error('壁纸地址不正确'); }
  if (url.username || url.password || url.protocol !== 'https:') throw new Error('壁纸地址不支持');
  if (url.origin === BING && url.pathname === '/th' &&
      /^OHR\.[A-Za-z0-9_-]+_1920x1080\.jpg$/.test(url.searchParams.get('id'))) return BING;
  if (url.origin === UNSPLASH && /^\/photo-[0-9]+-[a-z0-9]+$/.test(url.pathname)) return UNSPLASH;
  throw new Error('壁纸地址不属于支持的图源');
}

export function createWallpaperService({ fetchImpl = fetch, hasPermission = async () => true } = {}) {
  async function requestBytes(url, limit, signal) {
    const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000);
    let response;
    try { response = await fetchImpl(url, { signal: combined, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' }); }
    catch (error) {
      if (signal?.aborted) throw error;
      throw new Error(combined.aborted ? '壁纸加载超时，请重试' : '无法连接壁纸图源，请检查网络后重试');
    }
    if (!response.ok) throw new Error(`壁纸图源返回 ${response.status}，请稍后重试`);
    const tooLarge = () => new Error(limit === MAX_IMAGE_BYTES ? '壁纸图片请小于 25 MB' : '壁纸列表数据过大');
    if (Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      throw tooLarge();
    }
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (limit === MAX_IMAGE_BYTES && !['image/jpeg', 'image/png', 'image/webp'].includes(type)) {
      await response.body?.cancel();
      throw new Error('壁纸图片格式不支持，请选择其他图片');
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('壁纸图源返回空数据');
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        let chunk;
        try { chunk = await reader.read(); }
        catch (error) {
          if (signal?.aborted) throw error;
          throw new Error(combined.aborted ? '壁纸加载超时，请重试' : '壁纸数据读取中断，请检查网络后重试');
        }
        const { done, value } = chunk;
        if (done) break;
        size += value.byteLength;
        if (size > limit) { await reader.cancel(); throw tooLarge(); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    return new Blob(chunks, { type });
  }
  async function permission(origin) {
    if (!await hasPermission(`${origin}/*`)) throw new Error('缺少壁纸图源访问权限，请点击图源按钮授权后重试');
  }
  return {
    async list(source, signal) {
      wallpaperOrigins(source);
      if (source === 'unsplash') return structuredClone(curated);
      await permission(BING);
      const blob = await requestBytes(`${BING}/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN`, 1000000, signal);
      let payload;
      try { payload = JSON.parse(await blob.text()); } catch { throw new Error('壁纸列表格式不正确，请重试'); }
      const items = parseBingWallpapers(payload);
      if (!items.length) throw new Error('图源暂时没有可用壁纸，请重试或切换图源');
      return items;
    },
    async download(item, signal) {
      const origin = imageOrigin(item?.image);
      await permission(origin);
      return requestBytes(item.image, MAX_IMAGE_BYTES, signal);
    },
  };
}
