# SVG 上传与裁剪代码复核

日期：2026-10-12。

## 结论

原审查发现的两项 SVG 外观兼容性问题已修复。本次复核未发现新的重要问题。裁剪几何、取消后的异步结果校验及图片对象 URL 释放逻辑未发现重要问题。复核未修改源码。

## 已验证的修复

- 保留经过清理的 CSS 规则、class 和内联样式，由 SVG 解码器应用原生样式级联。真实 Chromium 中，`.red {fill:red} rect {fill:blue}` 对带有 red 类的矩形输出红色像素 `[255,0,0,255]`；`.red {fill:red !important}` 配合内联 `fill:blue` 同样输出红色像素。
- `display` 和 `visibility` 纳入静态属性白名单。真实 Chromium 中，`display:none` 的矩形输出透明像素 `[0,0,0,0]`；现有浏览器回归同时覆盖 `visibility="hidden"`。
- 复核新增样式保留路径：外部 fill/stroke URL、filter、内联外部 URL、`@import`、`@font-face` 和嵌套规则不进入清理后的输出。针对测试主机的外部请求计数为 0。

## 验证记录

- `node --test tests/icon-crop.test.js tests/site-icons.test.js`：12 项通过。
- `node tests/icon-crop-browser.mjs`：修复前后均通过；修复后的新增回归覆盖选择器优先级、重要声明、隐藏图形，既有 SVG 清理、透明背景、拖动、方向键、缩放重置、取消、失败保留、窄屏、保存刷新和 Dock 图标检查通过。
- 独立 Chromium 像素与清理输出复核：原先错误变蓝的两个样例修复后均为红色，原先显示的隐藏矩形修复后透明；外部资源测试无请求。

## 范围与限制

本次结论针对 `extension/svg-icon.js`、`icon-image.js`、`icon-crop-data.js`、`icon-cropper.js` 和 `icon-picker.js` 的静态 SVG 转换与裁剪流程。复杂嵌套 CSS、动画及依赖外部资源的 SVG 仍不在当前静态保留范围内。
