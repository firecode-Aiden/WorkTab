export async function compressImage(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("请选择 JPG、PNG 或 WebP 图片");
  if (file.size > 25000000) throw new Error("图片请小于 25 MB");
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error("图片无法读取，请选择其他图片"); }
  try {
    const scale = Math.min(1, 1920 / bitmap.width, 1280 / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#c6d8dc";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const result = canvas.toDataURL("image/jpeg", 0.78);
    if (result.length > 2500000)
      throw new Error("压缩后的图片仍然过大，请换用较小图片");
    return result;
  } finally { bitmap.close(); }
}
