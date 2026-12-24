import {
  normalizeTranslationConfig,
  TRANSLATION_HOSTS,
  translationOrigin,
} from "./translation-api.js";

export class TranslationSettings {
  constructor(form, request) {
    this.form = form;
    this.request = request;
    this.fields = form.elements;
    this.status = form.querySelector("[role=status]");
    this.error = form.querySelector("[role=alert]");
    this.controls = form.querySelector("fieldset");
    this.loaded = false;
    this.busy = false;
    form.addEventListener("submit", event => {
      event.preventDefault();
      void this.submit("save");
    });
    this.fields.enabled.addEventListener("change", () => {
      if (this.fields.enabled.checked) this.fields.widgetEnabled.checked = true;
    });
    form.querySelector("#test-translation").addEventListener("click", () => void this.submit("test"));
  }

  async load() {
    if (this.loaded || this.busy) return;
    this.busy = true;
    this.controls.disabled = true;
    this.error.textContent = "";
    try {
      this.fill(await this.request({ type: "translation-config" }));
      this.loaded = true;
    } catch (error) {
      this.error.textContent = error.message;
    } finally {
      this.busy = false;
      this.controls.disabled = !this.loaded;
    }
  }

  fill(config) {
    for (const field of ["endpoint", "model", "apiKey", "language"])
      this.fields.namedItem(field).value = config[field];
    this.fields.enabled.checked = config.enabled;
    this.fields.widgetEnabled.checked = config.widgetEnabled;
  }

  async submit(action) {
    if (this.busy || !this.loaded || !this.form.reportValidity()) return;
    this.error.textContent = "";
    this.status.textContent = "";
    this.controls.disabled = true;
    this.busy = true;
    try {
      const config = normalizeTranslationConfig({
        endpoint: this.fields.endpoint.value,
        model: this.fields.model.value,
        apiKey: this.fields.apiKey.value,
        language: this.fields.language.value,
        enabled: this.fields.enabled.checked,
      });
      if (action === "test" && !config.endpoint) throw new Error("请输入模型 API 地址和模型名称");
      const widgetEnabled = this.fields.widgetEnabled.checked;
      let origins = [];
      if (action === "test") origins = [translationOrigin(config.endpoint)];
      else if (widgetEnabled) origins = TRANSLATION_HOSTS;
      // Chrome 要求直接在当前点击或提交事件中申请权限。
      if (origins.length && !await chrome.permissions.request({ origins }))
        throw new Error("未获得浏览器访问权限，请授权后重试");
      if (action === "test") {
        this.status.textContent = "正在测试连接…";
        const { sample } = await this.request({ type: "translation-test", config });
        this.status.textContent = `连接成功。测试译文：${sample}`;
      } else {
        this.fill(await this.request({ type: "translation-save", config: { ...config, widgetEnabled } }));
        this.status.textContent = widgetEnabled
          ? "网页工具设置已保存。如未看到入口，请刷新网页。"
          : "网页工具设置已保存，悬浮入口已关闭。";
      }
    } catch (error) {
      this.status.textContent = "";
      this.error.textContent = error.message;
    } finally {
      this.busy = false;
      this.controls.disabled = false;
    }
  }
}
