export const SYSTEM_ICONS = [
  ["globe", "网站"],
  ["briefcase", "工作"],
  ["tools", "工具"],
  ["sparkles", "智能"],
  ["book", "阅读"],
  ["chat", "交流"],
  ["bag", "购物"],
  ["code", "代码"],
  ["home", "主页"],
  ["cloud", "云盘"],
  ["todo", "任务"],
  ["search", "搜索"],
  ["star", "收藏"],
  ["heart", "喜爱"],
  ["music", "音乐"],
  ["camera", "摄影"],
  ["play", "视频"],
  ["folder", "文件"],
  ["mail", "邮件"],
  ["rocket", "灵感"],
];

export function normalizeIcon(item) {
  const iconTransparent = item.iconTransparent === undefined ? false : item.iconTransparent;
  if (typeof iconTransparent !== "boolean") throw new Error("图标透明背景格式不正确");
  const iconType = item.iconType ?? (item.icon ? "system" : "text");
  if (!["system", "upload", "website", "text"].includes(iconType))
    throw new Error("图标类型不支持");
  let iconImage = "";
  if (iconType === "upload" || iconType === "website") {
    iconImage = item.iconImage;
    if (
      typeof iconImage !== "string" ||
      iconImage.length > 100000 ||
      !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]*$/.test(iconImage)
    ) {
      throw new Error("图标图片格式或大小不正确，请重新上传或获取");
    }
  }
  return { iconType, iconImage, iconTransparent };
}

export function iconText(name) {
  return Array.from(name.trim()).slice(0, 2).join("").toUpperCase() || "W";
}

function luminance(color) {
  const channels = [1, 3, 5].map((index) => {
    const value = parseInt(color.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

export function textForeground(color) {
  const background = luminance(color);
  const dark = luminance("#27313e");
  const whiteContrast = 1.05 / (background + 0.05);
  const darkContrast =
    (Math.max(background, dark) + 0.05) / (Math.min(background, dark) + 0.05);
  return darkContrast > whiteContrast ? "#27313e" : "#ffffff";
}
