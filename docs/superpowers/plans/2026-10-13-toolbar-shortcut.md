# 工具栏添加快捷方式实施计划

> 执行方式：在当前会话按任务实施与检查，不创建新聊天。当前目录不是 Git 仓库，不执行提交或工作树操作。

**目标：** 工具栏弹窗读取当前网页标题和网址、自动尝试获取图标并直接保存快捷方式。

**架构：** `toolbar-data.js` 负责标签页信息整理及复用模型的去重保存；`popup.html`、`popup.css`、`popup.js` 负责弹窗。`background.js` 保持串行写入，新增保存与图标消息；`site-icons.js` 支持浏览器提供的 favicon 优先候选。

**技术：** Chrome Manifest V3、原生 ES modules、现有 PNG/SVG 解码流程、Node test、Playwright Chromium。

## 任务一：标签页与快捷方式数据

- [x] 在 `tests/toolbar.test.js` 写失败测试，覆盖完整 URL、空标题、长标题、非法协议、多分类、重复网址保留字段、删除后重新添加及失效分类。
- [x] 执行 `node --test tests/toolbar.test.js`，确认新增功能尚不存在。
- [x] 创建 `extension/toolbar-data.js`，导出 `tabDetails(tab)` 与 `saveTabShortcut(document, value)`；调用 `safeUrl`、`applyOperation`、`fallbackCategory`，重复网址只合并分类。
- [x] 后台新增 `save-tab-shortcut`，在 `serial` 内读最新数据、去重、保存并调度同步。
- [x] 再运行数据测试，确认全部通过。

## 任务二：图标与弹窗

- [x] 为 `fetchSiteIcon` 增加浏览器 favicon 候选测试，验证优先读取及未授权服务器提示。
- [x] 创建真实扩展浏览器测试 `tests/popup-browser.mjs`，通过 `chrome.action.openPopup()` 打开工具栏弹窗，确认旧 manifest 尚无 popup。
- [x] manifest 增加 `activeTab`、`action.default_popup`，版本更新为 1.8.0，移除原来的 action 点击直接打开监听。
- [x] 弹窗通过 `chrome.tabs.query({ active: true, currentWindow: true })` 读取当前网页，填写可编辑名称、只读网址和多分类列表；显示图标获取状态和保存反馈。
- [x] 后台 `fetch-tab-icon` 从真实标签页读取 URL 与 favicon；同站点使用 activeTab 临时权限，其他主机使用已有可选权限检查。
- [x] 使用 `rasterizeIcon` 压缩自动获取图片，失败回退文字图标，独立图标服务器提供点击授权重试入口。
- [x] 保存失败保留输入，成功后禁用重复提交；保留打开 WorkTab 按钮。

## 任务三：验收与交付

- [x] 执行 `npm test`，确认现有及新增单元测试通过。
- [x] 执行 `npm run test:popup`，确认真实弹窗、自动图标、失败回退、多分类、去重并发、即时更新、内部页面和打开入口。
- [x] 执行 `npm run test:browser` 与 `npm run test:cloud` 检查新标签页及云同步回归。
- [x] 按 simplify 技能检查新增文件，按 requesting-code-review 技能请求独立代码审查并处理重要问题。
- [x] 更新 README 和中文验收记录，重新生成 `WorkTab.zip`，验证压缩包包含新增弹窗及对应 manifest。

