const SVG_NS = "http://www.w3.org/2000/svg";
const ELEMENTS = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "defs",
  "linearGradient",
  "radialGradient",
  "stop",
  "clipPath",
  "mask",
  "use",
  "symbol",
  "title",
  "desc",
  "text",
  "tspan",
]);
const ATTRIBUTES = new Set([
  "id",
  "class",
  "display",
  "visibility",
  "viewBox",
  "preserveAspectRatio",
  "width",
  "height",
  "x",
  "y",
  "x1",
  "x2",
  "y1",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "d",
  "points",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "opacity",
  "transform",
  "color",
  "offset",
  "stop-color",
  "stop-opacity",
  "gradientUnits",
  "gradientTransform",
  "spreadMethod",
  "fx",
  "fy",
  "fr",
  "clip-path",
  "clip-rule",
  "clipPathUnits",
  "mask",
  "maskUnits",
  "maskContentUnits",
  "font-size",
  "font-weight",
  "font-family",
  "font-style",
  "text-anchor",
  "dominant-baseline",
  "dx",
  "dy",
  "href",
]);

// 重新构建静态 SVG；源文档不进入页面 DOM，最终仅以 Image 解码为 PNG。
export function staticSvgBlob(source, { size = 128, preserveAspect = false } = {}) {
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
  const root = parsed.documentElement;
  if (
    parsed.querySelector("parsererror") ||
    root.localName !== "svg" ||
    root.namespaceURI !== SVG_NS
  )
    throw new Error("SVG 图标格式不正确");
  const output = document.implementation.createDocument(SVG_NS, "svg");
  const rules = [];
  for (const style of parsed.querySelectorAll("style")) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(style.textContent);
      for (const rule of sheet.cssRules) if (rule instanceof CSSStyleRule) rules.push(rule);
    } catch { /* 无效或复杂样式不进入静态图片 */ }
  }
  function safeAttribute(name, value) {
    return ATTRIBUTES.has(name) && !/[\\@]/.test(value) &&
      (name !== "href" || /^#[\w:.-]+$/.test(value)) &&
      (!/url\s*\(/i.test(value) || /^url\(\s*#[\w:.-]+\s*\)$/.test(value));
  }
  function cleanStyle(style) {
    const clean = document.createElement("span").style;
    for (const name of style) {
      const value = style.getPropertyValue(name);
      if (name !== "href" && safeAttribute(name, value))
        clean.setProperty(name, value, style.getPropertyPriority(name));
    }
    return clean.cssText;
  }
  function copy(node) {
    if (node.nodeType === Node.TEXT_NODE)
      return output.createTextNode(node.textContent);
    if (
      node.nodeType !== Node.ELEMENT_NODE ||
      node.namespaceURI !== SVG_NS ||
      !ELEMENTS.has(node.localName)
    )
      return null;
    const clean = output.createElementNS(SVG_NS, node.localName);
    for (const attr of node.attributes) {
      const name = attr.localName;
      const value = attr.value;
      if (!safeAttribute(name, value)) continue;
      if (
        attr.namespaceURI &&
        attr.namespaceURI !== "http://www.w3.org/1999/xlink"
      )
        continue;
      clean.setAttribute(name, value);
    }
    const inline = document.createElement("span").style;
    inline.cssText = node.getAttribute("style") ?? "";
    const style = cleanStyle(inline);
    if (style) clean.setAttribute("style", style);
    for (const child of node.childNodes) {
      const item = copy(child);
      if (item) clean.append(item);
    }
    return clean;
  }
  const clean = copy(root);
  // 保留静态样式规则，让 SVG 解码器按原生 CSS 优先级计算最终外观。
  // 所有声明均经白名单检查，@import、字体及其他嵌套规则不会进入输出。
  const css = rules.map(rule => `${rule.selectorText} { ${cleanStyle(rule.style)} }`).join("\n");
  if (css) {
    const style = output.createElementNS(SVG_NS, "style");
    style.textContent = css;
    clean.prepend(style);
  }
  if (!clean.hasAttribute("viewBox")) {
    const width = parseFloat(clean.getAttribute("width")) || 128;
    const height = parseFloat(clean.getAttribute("height")) || 128;
    clean.setAttribute("viewBox", `0 0 ${width} ${height}`);
  }
  const viewBox = clean.getAttribute("viewBox").trim().split(/[\s,]+/).map(Number);
  if (viewBox.length !== 4 || viewBox.some(value => !Number.isFinite(value)) || viewBox[2] <= 0 || viewBox[3] <= 0)
    throw new Error("SVG 图片尺寸不正确");
  const ratio = preserveAspect ? viewBox[2] / viewBox[3] : 1;
  clean.setAttribute("width", String(ratio >= 1 ? size : size * ratio));
  clean.setAttribute("height", String(ratio >= 1 ? size / ratio : size));
  output.replaceChild(clean, output.documentElement);
  return new Blob([new XMLSerializer().serializeToString(output)], {
    type: "image/svg+xml",
  });
}
