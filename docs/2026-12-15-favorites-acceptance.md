# WorkTab 1.12.0 独立收藏夹验收

- `npm test`：104 项通过。收藏测试涵盖安全网址、完整网址和锚点、类型识别、去重、查询、独立编辑和更换网址后的摘要清理。
- `npm run test:favorites`：在无头 Chromium 中实测新标签页入口、实际工具栏弹窗、保存当前文章及摘要、重复收藏提示、打开收藏夹、手动添加、筛选排序、跨标签实时更新、并行编辑、移除确认、刷新持久化和原链接跳转。工具栏不会为了获取图标重新请求包含查询参数的原页面。仅测试副本预授权本地夹具，安装包未增加站点权限。
- `npm run test:browser` 和 `npm run test:translation`：新标签页和网页翻译回归通过。
- 旧工具栏弹窗回归的扩展操作断言通过，末尾全局错误计数仍检测到 `chrome://settings/` 自身的 Mojo 脚本错误；同一问题已在原 1.10.0 包中复现。新增收藏测试通过。

截图：`test-results/favorites-desktop.png`、`test-results/favorites-mobile.png`。收藏只写当前浏览器的独立存储，不进入 WebDAV 或工作区备份。卡片封面为本地矢量图，不依赖站点图片服务。
