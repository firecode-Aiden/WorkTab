# WorkTab 1.13.0 网页悬浮工具验收

- `npm test`：105 项通过，包括一键添加已有快捷方式时保留原分类。
- `npm run test:translation`：无头 Chromium 验证三项操作、独立开关、重复添加提示、键盘关闭、窄屏布局、撤销站点权限，以及使用本机模拟 API 的双语显示、续译、停止和恢复。打开菜单、进入设置或保存网页均不请求模型。
- `npm run test:favorites`：独立收藏夹入口、卡片、筛选、编辑和跨页更新通过。
- `npm run test:browser`：新标签页接管、快捷方式、设置同步及窄屏布局通过。
- `WorkTab.zip`：54 个文件与 `extension/` 逐一比对一致。安装包保留可选网页权限。

截图：`test-results/page-tools.png` 显示默认菜单，`test-results/page-tools-mobile.png` 显示宽 390 像素下的双语和续译菜单。浏览器测试预授权站点；Chrome 授权弹窗和真实模型服务需要在安装环境按实际配置验证。
