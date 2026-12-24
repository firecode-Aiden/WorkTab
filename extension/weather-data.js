export const WEATHER_ORIGINS = [
  "https://geocoding-api.open-meteo.com/*",
  "https://api.open-meteo.com/*",
];
const CACHE_DURATION = 15 * 60 * 1000;

export function normalizeLocation(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || typeof value.name !== "string" ||
      !value.name.trim() || value.name.length > 100 ||
      !Number.isFinite(value.latitude) || Math.abs(value.latitude) > 90 ||
      !Number.isFinite(value.longitude) || Math.abs(value.longitude) > 180)
    throw new Error("天气地点格式不正确，请重新选择城市");
  return { name: value.name.trim(), latitude: value.latitude, longitude: value.longitude };
}

export function weatherCondition(code) {
  if (code === 0) return { name: "晴", kind: "sun" };
  if ([1, 2].includes(code)) return { name: "晴间多云", kind: "partly" };
  if (code === 3) return { name: "阴", kind: "cloud" };
  if ([45, 48].includes(code)) return { name: "雾", kind: "fog" };
  if ([51, 53, 55, 56, 57].includes(code)) return { name: "毛毛雨", kind: "rain" };
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return { name: "雨", kind: "rain" };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { name: "雪", kind: "snow" };
  if ([95, 96, 99].includes(code)) return { name: "雷雨", kind: "storm" };
  return { name: "未知", kind: "unknown" };
}

export function windDirection(degrees) {
  if (!Number.isFinite(degrees)) return "—";
  return ["北风", "东北风", "东风", "东南风", "南风", "西南风", "西风", "西北风"][Math.round(degrees / 45) % 8];
}

export function windLevel(speed) {
  if (!Number.isFinite(speed) || speed < 0) return null;
  const limits = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
  const level = limits.findIndex(limit => speed < limit);
  return level < 0 ? 12 : level;
}

function optionalNumber(value) {
  return Number.isFinite(value) ? value : null;
}

function normalizeForecast(raw) {
  const current = raw?.current;
  const daily = raw?.daily;
  if (!Number.isFinite(current?.temperature_2m) || !Array.isArray(daily?.time) || daily.time.length < 5)
    throw new Error("天气服务返回的数据不完整，请稍后重试");
  const days = daily.time.slice(0, 5).map((date, i) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(daily.temperature_2m_max?.[i]) || !Number.isFinite(daily.temperature_2m_min?.[i]))
      throw new Error("天气预报数据不完整，请稍后重试");
    return { date, code: optionalNumber(daily.weather_code?.[i]), high: daily.temperature_2m_max[i], low: daily.temperature_2m_min[i] };
  });
  return {
    current: {
      temperature: current.temperature_2m,
      code: optionalNumber(current.weather_code),
      humidity: optionalNumber(current.relative_humidity_2m),
      windSpeed: optionalNumber(current.wind_speed_10m),
      windDirection: optionalNumber(current.wind_direction_10m),
      pressure: optionalNumber(current.pressure_msl),
    },
    daily: days,
  };
}

export function createWeatherService({ storage, hasPermission, fetchImpl = fetch, now = Date.now }) {
  const pending = new Map();
  async function getJson(url, origin) {
    if (!(await hasPermission(origin))) throw new Error("请允许天气服务访问权限，再搜索地点或刷新天气");
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(12000), credentials: "omit", redirect: "error" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch {
      throw new Error("天气服务暂时无法连接，请检查网络后重试");
    }
  }

  async function search(query) {
    if (typeof query !== "string" || query.trim().length < 2 || query.length > 100)
      throw new Error("请输入至少两个字符的城市名称");
    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.search = new URLSearchParams({ name: query.trim(), count: "8", language: "zh", format: "json" });
    const raw = await getJson(url.href, WEATHER_ORIGINS[0]);
    return (raw.results ?? []).slice(0, 8).flatMap(item => {
      try {
        const location = normalizeLocation(item);
        const detail = [...new Set([item.admin1, item.admin2, item.country].filter(value => typeof value === "string" && value))].join(" · ");
        return [{ ...location, detail }];
      } catch { return []; }
    });
  }

  async function load(location, force) {
    const key = `weather:${location.latitude},${location.longitude}`;
    const stored = (await storage.get(key))[key];
    let cached;
    try {
      if (stored && Number.isFinite(stored.updatedAt) && stored.updatedAt <= now())
        cached = { data: normalizeForecast(stored.raw), updatedAt: stored.updatedAt, stale: false, error: "" };
    } catch { /* 无效缓存重新获取 */ }
    if (!force && cached && now() - cached.updatedAt < CACHE_DURATION) return cached;
    try {
      const url = new URL("https://api.open-meteo.com/v1/forecast");
      url.search = new URLSearchParams({
        latitude: String(location.latitude), longitude: String(location.longitude),
        current: "temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,pressure_msl",
        daily: "weather_code,temperature_2m_max,temperature_2m_min", timezone: "auto", forecast_days: "5", wind_speed_unit: "kmh",
      });
      const raw = await getJson(url.href, WEATHER_ORIGINS[1]);
      const data = normalizeForecast(raw);
      const updatedAt = now();
      await storage.set({ [key]: { raw, updatedAt } });
      return { data, updatedAt, stale: false, error: "" };
    } catch (error) {
      if (cached) return { ...cached, stale: true, error: error.message };
      throw error;
    }
  }

  function forecast(value, force = false) {
    const location = normalizeLocation(value);
    if (!location) throw new Error("请先设置天气地点");
    const key = `${location.latitude},${location.longitude}`;
    if (!pending.has(key)) pending.set(key, load(location, force).finally(() => pending.delete(key)));
    return pending.get(key);
  }
  return { search, forecast };
}
