# WorkTab 网页翻译实施计划

**目标：** 在普通网页按需生成双语内容，并在 WorkTab 设置管理本机的大模型连接。

**架构：** 设置页授权并保存配置，MV3 后台管理网页脚本、私有配置和 Chat Completions 请求；内容脚本收集网页文字并向原 DOM 邻近位置写入纯文本译文。

**技术栈：** 原生 JavaScript、Chrome MV3、Node.js 测试、Playwright Chromium。

1. 在 `tests/translation.test.js` 验证 `normalizeTranslationConfig()` 的 URL 和密钥边界，以及 `requestTranslations()` 的鉴权、响应匹配及失败处理；运行 `node --test tests/translation.test.js`，确认当前缺少模块。实现 `extension/translation-api.js` 后复测。
2. 在 `tests/translation-browser.mjs` 使用模拟 API 和实际 `extension/manifest.json`，覆盖设置授权后出现入口、测试样文、用户主动点击、原文与译文并列、失败后续译、停止、恢复和新增文本。先运行 `node tests/translation-browser.mjs` 确认设置入口缺失。
3. 在 `extension/translation-background.js` 管理 `translationConfig`、动态脚本及按页面隔离的批次请求；调整 `extension/background.js` 的消息权限校验，增加 `extension/manifest.json` 的 `scripting` 权限。
4. 在 `extension/newtab.html` 和 `extension/translation-settings.js` 提供配置和测试，在 `extension/app.js` 连接现有设置导航；在 `extension/translation-content.js` 和 `extension/translation-content.css` 实现网页内入口、文本批处理和双语显示。
5. 更新 `README.md`，登记 `npm run test:translation`。运行 `npm test`、`npm run test:translation` 和原设置相关的 `npm run test:browser`，记录模拟服务与真实模型验证边界。当前目录无 Git 元数据，直接保留源文件供加载。
