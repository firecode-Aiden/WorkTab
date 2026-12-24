# WorkTab 独立收藏夹实施计划

1. 在 `tests/favorites.test.js` 覆盖网址验证、类型识别、完整网址去重、编辑移除和卡片查询，运行 `node --test tests/favorites.test.js`，确认新增行为尚未实现。建立 `extension/favorites-data.js`。
2. 在 `extension/favorites-background.js` 接入本机存储、后台串行更新和活动网页元数据读取；在现有 `extension/background.js` 消息路由连接 `favorites-*` 命令。收藏本身不进入工作区文档。
3. 新增 `extension/favorites.html`、`favorites.css`、`favorites-page.js` 和原创矢量封面。在新标签页添加入口，在 `popup.html`、`popup.js`、`popup.css` 添加当前网页收藏和打开入口。
4. 使用 `tests/favorites-browser.mjs` 在 Chromium 加载测试副本，验证工具栏保存、卡片、去重、查找、编辑、多页刷新、移动视口和链接跳转。运行 `npm test`、收藏浏览器测试及相邻回归，保存验收截图并更新 `README.md`、`WorkTab.zip`。
