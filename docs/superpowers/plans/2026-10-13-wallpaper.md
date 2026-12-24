# 在线壁纸实施计划

> 在当前会话逐项实施并验证。目录不是 Git 仓库，不执行提交或创建分支。

**目标：** 用户在新标签页浏览网络壁纸，一键应用，离线和云同步均保留所选图片。

**架构：** wallpaper-data.js 负责图源、请求和校验；background-image.js 复用上传压缩；wallpaper-ui.js 负责弹窗状态。app.js 通过现有 mutate 保存背景，model.js 校验出处。

**技术栈：** 原生 JavaScript、Chrome MV3、Node test、Playwright。

## 任务一：数据与持久化

- [ ] 新建 tests/wallpaper.test.js：测试 parseBingWallpapers 对安全/不安全 URL 的处理；createWallpaperService 对权限、MIME、大小、HTTP错误的拒绝；randomWallpaper 避开当前；applyOperation 的背景部分更新和出处合并。
- [ ] 执行 `node --test tests/wallpaper.test.js`，确认失败来自缺少导出模块。
- [ ] 新建 extension/wallpaper-data.js，接口为 `wallpaperOrigins(source)`、`parseBingWallpapers(payload)`、`randomWallpaper(items,currentId)`、`createWallpaperService({fetchImpl,hasPermission})`；返回条目 `{id,title,credit,url,image,thumbnail}`。service 提供 `list(source,signal)` 和 `download(item,signal)`。
- [ ] model.js 校验可选 `backgroundAttribution` 为 `{id,title,credit,url}`，限制字符串长度，链接仅HTTPS。再次执行专项单测。

## 任务二：界面和图片

- [ ] 新建 tests/wallpaper-browser.mjs，使用真实扩展测试副本和网络路由：定位 `#wallpaper-dialog`，点击 `[data-wallpaper-id]`，检查本地dataURL、来源和跨页背景一致；模拟HTTP失败和离线刷新；关闭慢请求后确认背景不变。
- [ ] 执行 `node tests/wallpaper-browser.mjs`，确认入口或面板缺失时失败。
- [ ] 抽出 `compressImage(blob)` 到 extension/background-image.js，保持原上传压缩约束；app.js 导入复用。
- [ ] 新建 extension/wallpaper-ui.js 和 wallpaper.css，在 newtab.html 添加独立弹窗，app.js 绑定页脚和设置入口。WallpaperUI 接收文档读取和 mutate 回调；应用操作仅提交 `{type:'settings',value:{background:'custom',customBackground,backgroundAttribution}}`。
- [ ] 渲染当前来源和选中标记，处理加载、权限、下载错误与关闭取消。新本地上传将出处设为null。再次执行浏览器专项。

## 任务三：验收交付

- [ ] 执行 `npm test`、`npm run test:browser`、`npm run test:cloud` 和壁纸专项，读取退出码。
- [ ] 检查面板截图和窄屏截图，真实读取必应API及精选图片状态。
- [ ] 使用 simplify 与 requesting-code-review 检查新增代码，修复实质问题并复测。
- [ ] 更新 manifest 到1.10.0、README、assets/SOURCES.md 和中文验收记录，新增 `test:wallpapers` 脚本。
- [ ] 生成 WorkTab.zip，核对1.10.0、所有新增文件与可选权限；向用户交付安装包和使用方法。
