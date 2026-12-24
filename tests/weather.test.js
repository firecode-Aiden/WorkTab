import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultDocument, applyOperation, mergeDocuments, validateDocument } from "../extension/model.js";
import { normalizeLocation, weatherCondition, windDirection, windLevel, createWeatherService } from "../extension/weather-data.js";

const location = { name: "香港", latitude: 22.27832, longitude: 114.17469 };
const payload = {
  current: { time: "2026-10-12T12:00", temperature_2m: 29, relative_humidity_2m: 63, weather_code: 0, wind_speed_10m: 7, wind_direction_10m: 90, pressure_msl: 1009 },
  daily: { time: ["2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16"], weather_code: [0, 1, 2, 3, 61], temperature_2m_max: [30, 31, 29, 28, 27], temperature_2m_min: [25, 25, 24, 23, 22] },
};

test("地点允许零坐标并拒绝越界、非数值或无名称", () => {
  assert.deepEqual(normalizeLocation({ name: " 零点 ", latitude: 0, longitude: 0 }), { name: "零点", latitude: 0, longitude: 0 });
  assert.equal(normalizeLocation(null), null);
  for (const bad of [{ ...location, latitude: 91 }, { ...location, longitude: -181 }, { ...location, latitude: "22" }, { ...location, name: "" }]) assert.throws(() => normalizeLocation(bad), /地点/);
});

test("天气组件不改变默认布局，地点在备份和两端合并中保留", () => {
  const doc = createDefaultDocument();
  assert.equal(doc.widgets.length, 4);
  const updated = applyOperation(doc, { type: "upsert", collection: "widgets", value: { id: "widget-weather", type: "weather", categoryId: "home", order: 10, pinned: false, location } });
  const merged = mergeDocuments(doc, updated);
  assert.deepEqual(merged.widgets.find(w => w.type === "weather").location, location);
  const bad = structuredClone(merged);
  bad.widgets.find(w => w.type === "weather").location.latitude = 100;
  assert.throws(() => validateDocument(bad), /地点/);
});

test("气象代码区分晴、雨、雪和雷暴，未知代码不伪装晴天", () => {
  assert.equal(weatherCondition(0).name, "晴");
  assert.equal(weatherCondition(61).kind, "rain");
  assert.equal(weatherCondition(75).kind, "snow");
  assert.equal(weatherCondition(95).kind, "storm");
  assert.equal(weatherCondition(999).name, "未知");
  assert.equal(windDirection(90), "东风");
  assert.equal(windDirection(359), "北风");
  assert.equal(windLevel(7), 2);
});

function fixture() {
  const values = {};
  const requests = [];
  let now = 1000000;
  let offline = false;
  let allowed = true;
  let response = payload;
  const service = createWeatherService({
    storage: { get: async key => ({ [key]: values[key] }), set: async value => Object.assign(values, value) },
    hasPermission: async () => allowed,
    now: () => now,
    fetchImpl: async (url, options) => { requests.push({ url: new URL(url), options }); if (offline) throw new Error("offline"); return new Response(JSON.stringify(response)); },
  });
  return { service, requests, setTime: value => { now = value; }, setOffline: () => { offline = true; }, deny: () => { allowed = false; }, respond: value => { response = value; } };
}

test("缓存避免重复取数，过期网络失败保留上次天气并标记过期", async () => {
  const f = fixture();
  const first = await f.service.forecast(location);
  assert.equal(first.data.current.temperature, 29);
  assert.equal(first.data.daily.length, 5);
  await f.service.forecast(location);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].url.origin, "https://api.open-meteo.com");
  assert.equal(f.requests[0].options.credentials, "omit");
  f.setTime(2000000);
  f.setOffline();
  const stale = await f.service.forecast(location);
  assert.equal(stale.stale, true);
  assert.equal(stale.updatedAt, first.updatedAt);
  assert.equal(stale.data.current.temperature, 29);
  await assert.rejects(() => f.service.forecast({ ...location, latitude: 1 }), /天气/);
});

test("缺少数值不输出虚假零值，权限拒绝不发起网络请求", async () => {
  const f = fixture();
  f.respond({ ...payload, current: { ...payload.current, temperature_2m: null } });
  await assert.rejects(() => f.service.forecast(location), /天气/);
  f.deny();
  await assert.rejects(() => f.service.search("香港"), /权限/);
  assert.equal(f.requests.length, 1);
});

test("城市搜索保留同名地点的区分信息及坐标，空结果可正常处理", async () => {
  const f = fixture();
  f.respond({ results: [{ name: "香港", latitude: 22.2, longitude: 114.1, admin1: "香港", country: "中国" }] });
  const results = await f.service.search("香港");
  assert.equal(results[0].name, "香港");
  assert.match(results[0].detail, /中国/);
  assert.equal(f.requests[0].url.searchParams.get("language"), "zh");
  f.respond({});
  assert.deepEqual(await f.service.search("无匹配"), []);
});
