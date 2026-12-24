import { $, el } from "./ui.js";
import { WEATHER_ORIGINS, normalizeLocation, weatherCondition, windDirection, windLevel } from "./weather-data.js";

function weatherIcon(code) {
  const condition = weatherCondition(code);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 40 40");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", condition.name);
  const use = document.createElementNS(svg.namespaceURI, "use");
  use.setAttribute("href", `assets/weather-icons.svg#${condition.kind}`);
  svg.append(use);
  return svg;
}

function actionButton(label, action, className) {
  const button = el("button", className, label);
  button.type = "button";
  button.dataset.action = action;
  return button;
}

function number(value, suffix = "") {
  return Number.isFinite(value) ? Math.round(value) + suffix : "—";
}

export class WeatherUI {
  constructor(request) {
    this.request = request;
    this.location = null;
    this.selected = null;
    this.result = null;
    this.key = "";
    this.epoch = 0;
    this.searchEpoch = 0;
    this.loading = false;
    this.error = "";
    $("#weather-search").addEventListener("click", () => this.search());
    $("#weather-query").addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); this.search(); }
    });
  }

  edit(item) {
    this.searchEpoch++;
    const active = item.type === "weather";
    $("#weather-settings").hidden = !active;
    this.selected = active ? normalizeLocation(item.location) : null;
    $("#weather-query").value = this.selected?.name ?? "";
    $("#weather-results").replaceChildren();
    $("#weather-search-status").textContent = "";
    $("#weather-selected").textContent = this.selected ? "当前地点：" + this.selected.name : "尚未选择地点";
    $("#weather-search").disabled = false;
  }

  async allow() {
    const granted = await chrome.permissions.request({ origins: WEATHER_ORIGINS });
    if (!granted) throw new Error("未获得天气服务访问权限，请允许访问后重试");
  }

  async search() {
    if ($("#weather-search").disabled) return;
    const epoch = ++this.searchEpoch;
    const query = $("#weather-query").value.trim();
    const status = $("#weather-search-status");
    $("#weather-search").disabled = true;
    $("#weather-results").replaceChildren();
    status.textContent = "正在搜索…";
    try {
      if (query.length < 2) throw new Error("请输入至少两个字符的城市名称");
      await this.allow();
      const results = await this.request({ type: "weather-search", query });
      if (epoch !== this.searchEpoch) return;
      status.textContent = results.length ? "请选择地点，再保存组件。" : "没有找到城市，可以尝试英文名称，如 Hong Kong。";
      for (const item of results) {
        const button = el("button", "weather-city-result");
        button.type = "button";
        button.append(el("strong", "", item.name), el("small", "", item.detail || `${item.latitude}, ${item.longitude}`));
        button.addEventListener("click", () => {
          this.selected = normalizeLocation(item);
          $("#weather-selected").textContent = `已选择：${item.name}${item.detail ? " · " + item.detail : ""}`;
          for (const row of $("#weather-results").children) row.setAttribute("aria-pressed", String(row === button));
        });
        button.setAttribute("aria-pressed", "false");
        $("#weather-results").append(button);
      }
    } catch (error) {
      if (epoch === this.searchEpoch) status.textContent = error.message;
    } finally {
      if (epoch === this.searchEpoch) $("#weather-search").disabled = false;
    }
  }

  update(item) {
    const location = item && !item.deleted ? normalizeLocation(item.location) : null;
    const key = JSON.stringify(location);
    if (key === this.key) { this.draw(); return; }
    this.epoch++;
    this.key = key;
    this.location = location;
    this.result = null;
    this.error = "";
    this.loading = false;
    if (location) void this.refresh();
    else this.draw();
  }

  async refresh(force = false) {
    if (!this.location || this.loading) return;
    const epoch = this.epoch;
    this.loading = true;
    this.error = "";
    this.draw();
    try {
      const result = await this.request({ type: "weather-forecast", location: this.location, force });
      if (epoch === this.epoch) this.result = result;
    } catch (error) {
      if (epoch === this.epoch) this.error = error.message;
    } finally {
      if (epoch === this.epoch) { this.loading = false; this.draw(); }
    }
  }

  async manualRefresh() {
    await this.allow();
    await this.refresh(true);
  }

  draw() {
    const card = $("#weather-card");
    card.replaceChildren();
    if (!this.location) {
      const empty = el("div", "weather-empty");
      empty.append(weatherIcon(2), el("strong", "", "你那里的天气如何？"), actionButton("设置地点", "weather-settings", "button"));
      card.append(empty);
      return;
    }
    if (!this.result) {
      const empty = el("div", "weather-empty");
      empty.append(weatherIcon(null), el("strong", "", this.location.name), el("p", "weather-message", this.loading ? "正在获取天气…" : this.error || "等待天气数据"));
      const buttons = el("div", "weather-empty-actions");
      buttons.append(actionButton("更换地点", "weather-settings", "button"), actionButton("重试", "weather-refresh", "button"));
      empty.append(buttons);
      card.append(empty);
      return;
    }
    const { current, daily } = this.result.data;
    const today = daily[0];
    const summary = el("div", "weather-summary");
    summary.append(el("strong", "weather-temperature", number(current.temperature, "°")));
    const place = actionButton(this.location.name, "weather-settings", "weather-place");
    place.title = "点击更换地点：" + this.location.name;
    const condition = el("div", "weather-condition");
    condition.append(place, weatherIcon(current.code));
    summary.append(condition, el("p", "weather-range", `${weatherCondition(current.code).name} ${number(today.high, "°")} ~ ${number(today.low, "°")}`));
    const details = el("div", "weather-details");
    const metrics = el("div", "weather-metrics");
    const level = windLevel(current.windSpeed);
    for (const [value, label] of [[number(current.humidity, "%"), "湿度"], [level === null ? "—" : level + "级", windDirection(current.windDirection)], [number(current.windSpeed, "km/h"), "风速"], [number(current.pressure), "百帕"]]) {
      const metric = el("div");
      metric.append(el("b", "", value), el("span", "", label));
      metrics.append(metric);
    }
    const forecast = el("div", "weather-forecast");
    for (const day of daily) {
      const date = new Date(day.date + "T12:00:00");
      const cell = el("div", "weather-day");
      cell.title = `${day.date} ${weatherCondition(day.code).name} ${number(day.high, "°")} / ${number(day.low, "°")}`;
      cell.append(weatherIcon(day.code), el("span", "", date.getDate() + "日"), el("small", "", "周" + ["日", "一", "二", "三", "四", "五", "六"][date.getDay()]));
      forecast.append(cell);
    }
    const footer = el("div", "weather-footer");
    const stale = this.result.stale || Boolean(this.error);
    let status = new Date(this.result.updatedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) + " 更新";
    if (this.loading) status = "正在更新…";
    else if (stale) status = "缓存 · " + status;
    const label = el("span", stale ? "weather-stale" : "", status);
    label.title = this.error || this.result.error || "天气每 15 分钟更新";
    label.setAttribute("role", "status");
    const source = el("a", "", "Open-Meteo");
    source.href = "https://open-meteo.com/";
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    const refresh = actionButton("↻", "weather-refresh", "weather-refresh");
    refresh.setAttribute("aria-label", "刷新天气");
    refresh.title = "刷新天气";
    refresh.disabled = this.loading;
    footer.append(label, source, refresh);
    details.append(metrics, forecast, footer);
    card.append(summary, details);
  }
}
