function dimensions(width, height) {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0)
    throw new Error("图片尺寸不正确");
}

export function fillZoom(width, height) {
  dimensions(width, height);
  return Math.max(width, height) / Math.min(width, height);
}

export function cropLayout(width, height, zoom = 1, x = 0, y = 0, size = 128) {
  dimensions(width, height);
  if (!Number.isFinite(zoom) || zoom <= 0 || !Number.isFinite(size) || size <= 0)
    throw new Error("图片缩放比例不正确");
  const scale = Math.min(size / width, size / height) * zoom;
  const scaledWidth = width * scale;
  const scaledHeight = height * scale;
  const clamp = (value, range) => Math.max(-range, Math.min(range, value));
  return {
    x: (size - scaledWidth) / 2 + clamp((Number.isFinite(x) ? x : 0) * size, Math.abs(size - scaledWidth) / 2),
    y: (size - scaledHeight) / 2 + clamp((Number.isFinite(y) ? y : 0) * size, Math.abs(size - scaledHeight) / 2),
    width: scaledWidth,
    height: scaledHeight,
  };
}
