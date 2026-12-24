# 分组预览网站链接实施计划

> 在当前会话按 executing-plans 逐项执行。工作目录无 Git 元数据，直接修改现有工作区。

**目标：** 折叠分组图标直接打开网站，其余区域展开分组，并显示清晰图标边界。

**架构：** ui.js 复用 siteLink 创建预览链接，展开按钮和预览作为兄弟元素。styles.css 控制指针命中与视觉边界，保留 Dock 和拖动分组行为。

**技术栈：** 原生 JavaScript、CSS、Chrome 扩展、Playwright、Node test runner。

## 任务一：补充行为回归

- [x] 修改 tests/folders-browser.mjs：创建分组后检查两个预览链接；使用 context.route 本地响应网站，真实点击验证弹出的页面 URL 和分组弹窗关闭；修改 openInNewTab 后验证当前页跳转，再恢复设置。
- [x] 运行 `npm run test:folders`，预期缺少预览链接而失败。

## 任务二：实现与样式

- [x] 修改 extension/ui.js：folderPreview 增加可点击预览选项，使用 `siteLink(member, doc.settings.openInNewTab)`；预览链接 `draggable = false`。网格卡片使用覆盖按钮与独立预览，卡片携带分组拖动数据；Dock 保持原有整体按钮。
- [x] 修改 extension/styles.css：网格卡片采用纵向布局；展开按钮绝对覆盖卡片，预览与文字设为 `pointer-events: none`，链接设为 `pointer-events: auto`；链接增加 57px 圆角底框、描边、阴影和聚焦反馈。
- [x] 在 tests/folders-browser.mjs 检查空白、名称、数量、键盘激活，预览图标拖动仍移动分组，以及四图标边界和窄屏布局。

## 任务三：验证与交付

- [x] 执行 `npm test`、`npm run test:folders`、`npm run test:drag-folder`、`npm run test:transparent-icon`。
- [x] 检查测试截图并使用 simplify 复核修改代码。
- [x] 更新 README.md 的分组操作说明，写中文验收记录，更新 WorkTab.zip 并检查压缩包文件与源文件一致。
