import { staticSvgBlob } from "./svg-icon.js";
import { cropLayout } from "./icon-crop-data.js";

export async function decodeIcon(blob) {
  if (blob.size > 5000000) throw new Error("图标图片请小于 5 MB");
  const isSvg = blob.type === "image/svg+xml" || /\.svg$/i.test(blob.name ?? "");
  if (isSvg) blob = staticSvgBlob(await blob.text(), { size: 1024, preserveAspect: true });
  const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const ascii = String.fromCharCode(...header);
  const supported = ascii.startsWith("\x89PNG\r\n\x1a\n") ||
    (header[0] === 255 && header[1] === 216 && header[2] === 255) || ascii.startsWith("GIF8") ||
    (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") ||
    (header[0] === 0 && header[1] === 0 && header[2] === 1 && header[3] === 0);
  if (!supported && !isSvg) throw new Error("请选择 PNG、JPG、WebP、GIF、ICO 或 SVG 图片");
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error();
    return { image, dispose: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("图标图片无法解码，请换用其他图片");
  }
}

export function drawCrop(canvas, image, zoom = 1, x = 0, y = 0) {
  const rect = cropLayout(image.naturalWidth, image.naturalHeight, zoom, x, y, canvas.width);
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, rect.x, rect.y, rect.width, rect.height);
  return rect;
}

export function cropPng(image, zoom = 1, x = 0, y = 0) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  drawCrop(canvas, image, zoom, x, y);
  const result = canvas.toDataURL("image/png");
  if (result.length > 100000) throw new Error("图标压缩后仍然过大，请换用更简单的图片");
  return result;
}

export async function rasterizeIcon(blob) {
  const decoded = await decodeIcon(blob);
  try { return cropPng(decoded.image); }
  finally { decoded.dispose(); }
}
