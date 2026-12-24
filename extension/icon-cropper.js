import { $ } from "./ui.js";
import { fillZoom } from "./icon-crop-data.js";
import { drawCrop, cropPng } from "./icon-image.js";

export class IconCropper {
  constructor() {
    this.dialog = $("#icon-crop-dialog");
    this.canvas = $("#icon-crop-canvas");
    this.resolve = null;
    this.decoded = null;
    this.drag = null;
    this.dialog.addEventListener("close", () => { if (!this.dialog.open) this.finish(null); });
    $("#icon-crop-cancel").addEventListener("click", () => this.cancel());
    $("#icon-crop-close").addEventListener("click", () => this.cancel());
    $("#icon-crop-apply").addEventListener("click", () => {
      if (!this.decoded) return;
      try { this.finish(cropPng(this.decoded.image, this.zoom, this.x, this.y)); }
      catch (error) { $("#icon-crop-error").textContent = error.message; }
    });
    $("#icon-crop-zoom").addEventListener("input", event => {
      this.zoom = Number(event.target.value);
      this.draw();
    });
    for (const id of ["icon-crop-fit", "icon-crop-reset", "icon-crop-fill"])
      $("#" + id).addEventListener("click", () => {
        this.zoom = id === "icon-crop-fill" ? fillZoom(this.decoded.image.naturalWidth, this.decoded.image.naturalHeight) : 1;
        this.x = this.y = 0;
        this.draw();
      });
    this.canvas.addEventListener("pointerdown", event => {
      if (!this.decoded || event.button !== 0) return;
      event.preventDefault();
      this.canvas.focus();
      this.canvas.setPointerCapture(event.pointerId);
      this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, offsetX: this.x, offsetY: this.y };
    });
    this.canvas.addEventListener("pointermove", event => {
      if (!this.drag || event.pointerId !== this.drag.id) return;
      const size = this.canvas.getBoundingClientRect().width;
      this.x = this.drag.offsetX + (event.clientX - this.drag.x) / size;
      this.y = this.drag.offsetY + (event.clientY - this.drag.y) / size;
      this.draw();
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
      this.canvas.addEventListener(type, () => { this.drag = null; });
    this.canvas.addEventListener("keydown", event => {
      if (!this.decoded || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const step = event.shiftKey ? 0.1 : 0.04;
      if (event.key === "ArrowLeft") this.x -= step;
      if (event.key === "ArrowRight") this.x += step;
      if (event.key === "ArrowUp") this.y -= step;
      if (event.key === "ArrowDown") this.y += step;
      this.draw();
    });
  }

  open(decoded) {
    this.cancel();
    this.decoded = decoded;
    this.zoom = 1;
    this.x = this.y = 0;
    $("#icon-crop-error").textContent = "";
    $("#icon-crop-zoom").max = String(Math.max(4, fillZoom(decoded.image.naturalWidth, decoded.image.naturalHeight)));
    this.draw();
    return new Promise(resolve => {
      this.resolve = resolve;
      try { this.dialog.showModal(); this.canvas.focus(); }
      catch (error) { this.finish(null); throw error; }
    });
  }

  draw() {
    if (!this.decoded) return;
    const rect = drawCrop(this.canvas, this.decoded.image, this.zoom, this.x, this.y);
    this.x = (rect.x - (this.canvas.width - rect.width) / 2) / this.canvas.width;
    this.y = (rect.y - (this.canvas.height - rect.height) / 2) / this.canvas.height;
    $("#icon-crop-zoom").value = String(this.zoom);
    $("#icon-crop-zoom-value").textContent = Math.round(this.zoom * 100) + "%";
  }

  finish(result) {
    const resolve = this.resolve;
    this.resolve = null;
    this.drag = null;
    this.decoded?.dispose();
    this.decoded = null;
    this.canvas.getContext("2d").clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.dialog.open) this.dialog.close();
    resolve?.(result);
  }

  cancel() { this.finish(null); }
}
