import { safeUrl } from "./model.js";
import { SYSTEM_ICONS } from "./icon-data.js";
import { permissionOrigin } from "./webdav.js";
import { $, el, brand } from "./ui.js";
import { decodeIcon, rasterizeIcon } from "./icon-image.js";
import { IconCropper } from "./icon-cropper.js";

export class IconPicker {
  constructor(form, request) {
    this.form = form;
    this.request = request;
    this.session = 0;
    this.sequence = 0;
    this.images = { upload: "", website: "" };
    this.sources = { upload: null, website: null };
    this.cropper = new IconCropper();
    this.busy = false;
    this.permissionHost = "";
    for (const radio of form.querySelectorAll('[name="iconType"]')) {
      radio.addEventListener("change", () => {
        this.cropper.cancel();
        this.sequence++;
        this.setBusy(false);
        this.permissionHost = "";
        $("#grant-icon-host").hidden = true;
        if (radio.value === "system" && !form.elements.icon.value)
          form.elements.icon.value = "globe";
        this.render();
        this.defaultStatus();
      });
    }
    for (const name of ["name", "color", "iconTransparent"])
      form.elements
        .namedItem(name)
        .addEventListener("input", () => this.render());
    form.elements.url.addEventListener("input", () => {
      this.sequence++;
      this.setBusy(false);
      this.permissionHost = "";
      $("#grant-icon-host").hidden = true;
      if (this.type() === "website")
        this.status("网址已更改，点击按钮重新获取图标");
    });
    $("#system-icon-grid").addEventListener("click", (event) => {
      const button = event.target.closest("[data-system-icon]");
      if (!button) return;
      form.elements.icon.value = button.dataset.systemIcon;
      this.render();
      this.defaultStatus();
    });
    $("#shortcut-icon-upload").addEventListener("change", (event) =>
      this.upload(event.target.files[0]),
    );
    $("#fetch-shortcut-icon").addEventListener("click", () => this.fetch());
    $("#crop-shortcut-icon").addEventListener("click", () => this.cropCurrent());
    $("#grant-icon-host").addEventListener("click", () =>
      this.fetch(this.permissionHost),
    );
    form.closest("dialog").addEventListener("close", () => {
      this.cropper.cancel();
      this.sequence++;
      this.setBusy(false);
    });
  }

  type() {
    return this.form.elements.iconType.value || "text";
  }

  reset(item) {
    this.cropper.cancel();
    this.session++;
    this.sequence++;
    this.images = { upload: "", website: "" };
    this.sources = { upload: null, website: null };
    const type = item?.iconType ?? (item?.icon ? "system" : "text");
    if (type === "upload" || type === "website")
      this.images[type] = item.iconImage || "";
    this.form.elements.iconType.value = type;
    this.form.elements.iconTransparent.checked = item?.iconTransparent ?? false;
    this.permissionHost = "";
    $("#grant-icon-host").hidden = true;
    $("#shortcut-icon-upload").value = "";
    const options = [...SYSTEM_ICONS];
    if (item?.icon && !options.some(([id]) => id === item.icon))
      options.unshift([item.icon, "当前图标"]);
    $("#system-icon-grid").replaceChildren(
      ...options.map(([id, name]) => {
        const button = el("button", "system-icon-option");
        button.type = "button";
        button.dataset.systemIcon = id;
        button.setAttribute("aria-label", `系统图标：${name}`);
        button.title = name;
        button.append(
          brand({ iconType: "system", icon: id, name, color: "#edf2ff" }),
        );
        return button;
      }),
    );
    this.setBusy(false);
    this.render();
    this.defaultStatus();
  }

  render() {
    const type = this.type();
    $("#crop-shortcut-icon").hidden = !["upload", "website"].includes(type) || !this.images[type];
    this.form.elements.color.disabled = this.form.elements.iconTransparent.checked;
    for (const kind of ["system", "upload", "website", "text"])
      $("#icon-panel-" + kind).hidden = kind !== type;
    for (const button of $("#system-icon-grid").querySelectorAll("button")) {
      const selected =
        button.dataset.systemIcon === this.form.elements.icon.value;
      button.setAttribute("aria-pressed", String(selected));
    }
    const choice = this.value(false);
    $("#icon-preview").replaceChildren(
      brand({
        ...choice,
        name: this.form.elements.name.value || "网站",
        color: this.form.elements.color.value,
      }),
    );
  }

  status(message, error = false) {
    $("#icon-picker-status").textContent = message;
    $("#icon-picker-status").classList.toggle("error", error);
  }

  defaultStatus() {
    const type = this.type();
    if (type === "text") this.status("根据名称和颜色自动生成");
    else if (type === "system") this.status("选择一个内置图标");
    else if (this.images[type]) this.status("图标已准备好，保存后应用与同步");
    else
      this.status(
        type === "upload"
          ? "选择本地图片作为图标"
          : "点击按钮，从网站链接获取图标",
      );
  }

  setBusy(busy) {
    this.busy = busy;
    this.form.querySelector('[type="submit"]').disabled = busy;
    $("#fetch-shortcut-icon").disabled = busy;
    $("#grant-icon-host").disabled = busy;
    $("#crop-shortcut-icon").disabled = busy;
  }

  value(required = true) {
    const iconType = this.type();
    if (required && this.busy) throw new Error("图标正在处理，请稍候再保存");
    const iconImage = this.images[iconType] || "";
    if (required && ["upload", "website"].includes(iconType) && !iconImage)
      throw new Error("请先上传或获取图标，或选择系统/文字图标");
    return {
      iconType,
      iconImage,
      iconTransparent: this.form.elements.iconTransparent.checked,
      icon:
        iconType === "system" ? this.form.elements.icon.value || "globe" : "",
    };
  }

  current(session, sequence) {
    return (
      this.session === session &&
      this.sequence === sequence &&
      this.form.closest("dialog").open
    );
  }

  async upload(file) {
    if (!file) return;
    this.cropper.cancel();
    const session = this.session;
    const sequence = ++this.sequence;
    this.setBusy(true);
    this.status("正在准备图片…");
    try {
      const decoded = await decodeIcon(file);
      if (!this.current(session, sequence)) { decoded.dispose(); return; }
      this.status("调整图片后点击应用裁剪");
      const image = await this.cropper.open(decoded);
      if (!this.current(session, sequence)) return;
      if (!image) { this.defaultStatus(); return; }
      this.images.upload = image;
      this.sources.upload = file;
      this.render();
      this.defaultStatus();
    } catch (error) {
      if (this.current(session, sequence)) this.status(error.message, true);
    } finally {
      if (this.current(session, sequence)) this.setBusy(false);
      $("#shortcut-icon-upload").value = "";
    }
  }

  async cropCurrent() {
    const type = this.type();
    if (!this.images[type] || this.busy) return;
    const session = this.session;
    const sequence = ++this.sequence;
    this.setBusy(true);
    try {
      const source = this.sources[type] ?? await (await window.fetch(this.images[type])).blob();
      const decoded = await decodeIcon(source);
      if (!this.current(session, sequence)) { decoded.dispose(); return; }
      const image = await this.cropper.open(decoded);
      if (!this.current(session, sequence)) return;
      if (image) this.images[type] = image;
      this.render();
      this.defaultStatus();
    } catch (error) {
      if (this.current(session, sequence)) this.status(error.message, true);
    } finally {
      if (this.current(session, sequence)) this.setBusy(false);
    }
  }

  async fetch(permissionHost = "") {
    const session = this.session;
    const sequence = ++this.sequence;
    const website = this.form.elements.url.value.trim();
    this.setBusy(true);
    this.status("正在获取网站图标…");
    try {
      const url = safeUrl(website);
      const origin = permissionOrigin(permissionHost || url);
      // 必须在用户点击回调的首次异步等待之前申请权限。
      const granted = await chrome.permissions.request({ origins: [origin] });
      if (!this.current(session, sequence)) return;
      if (!granted)
        throw new Error("未获得访问权限，请允许访问或选择其他图标方式");
      const excluded = [];
      for (let attempt = 0; attempt < 6; attempt++) {
        const result = await this.request({
          type: "fetch-icon",
          url,
          excluded,
        });
        if (!this.current(session, sequence)) return;
        if (result.needsPermission) {
          this.permissionHost = result.needsPermission;
          $("#grant-icon-host").hidden = false;
          this.status(
            "图标位于 " +
              new URL(result.needsPermission).hostname +
              "，请允许访问后重试",
          );
          return;
        }
        const bytes = Uint8Array.from(atob(result.base64), (character) =>
          character.charCodeAt(0),
        );
        let image;
        try {
          image = await rasterizeIcon(new Blob([bytes], { type: result.mime }));
        } catch {
          if (!this.current(session, sequence)) return;
          excluded.push(result.source);
          continue;
        }
        if (!this.current(session, sequence)) return;
        this.images.website = image;
        this.sources.website = new Blob([bytes], { type: result.mime });
        this.form.elements.iconTransparent.checked = true;
        this.permissionHost = "";
        $("#grant-icon-host").hidden = true;
        this.render();
        this.defaultStatus();
        return;
      }
      throw new Error(
        "没有获取到可用的网站图标，请上传图片或使用系统/文字图标",
      );
    } catch (error) {
      if (this.current(session, sequence)) this.status(error.message, true);
    } finally {
      if (this.current(session, sequence)) this.setBusy(false);
    }
  }
}
