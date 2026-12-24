# WebDAV 同步与提示修复验收

交付版本：1.7.1。

## 已修复

WebDAV 请求明确不携带网页登录 Cookie，保留账号密码 Basic Authorization。KodBox 已登录状态下将 Chrome GET 转成 PROPFIND 的行为不再影响文件读取。服务器返回 XML/HTML 时提示明确中文原因，并保留本地及远端文件。

全局提示采用手动 Popover，进入浏览器顶层并置于当前 modal 内，避免遮罩和 inert 限制；不抢焦点、不阻挡操作，4.5 秒后消失。桌面、390 和 320 像素宽度消息完整换行，无横向截断。连接测试结果保留在同步面板，清楚区分目录可访问与文件可读写；保存新配置后清空旧测试结果。

## 验证

- 修复前 Chromium 扩展模拟已存在 kodUserID Cookie，将已有同步文件 GET 改成 XML PROPFIND 响应，无法完成同步；修复后首次上传及后续双设备读写全部通过，PROPFIND/GET/PUT 均未携带 Cookie。
- 修复前提示命中测试显示 modal 遮挡；修复后桌面及窄屏、关闭设置后新弹窗、重复提示和自动消失全部通过。
- `npm test`：67 项通过，0 失败，包含 XML 非 JSON 响应不覆盖远端。
- `npm run test:browser`：新标签页、基础操作、设置、图片、窄屏无脚本错误通过。
- `npm run test:sync-feedback`：桌面和窄屏顶层提示与完整显示通过。截图 sync-feedback-1440.png、sync-feedback-390.png、sync-feedback-320.png。
- `npm run test:cloud`：双设备同步、图标/裁剪、Dock、分组、天气分类、自动同步、认证失败、连接测试持久结果、Cookie 隔离全部通过。截图 webdav-error-feedback.png。
- 独立只读审查依据修复计划复核，未发现阻断交付的问题，运行 WebDAV 单测及两项浏览器脚本通过。

用户服务器匿名 GET 返回 401，未使用用户凭据或修改其服务器。真实账户最终同步需用户在新版中重试；本次测试复现并验证了与截图和首次同步成功现象一致的 KodBox Cookie 转换行为。

## 安装包

`WorkTab.zip` 仅包含 31 个扩展文件及 README，版本 1.7.1。生产 manifest 无预授权 host_permissions。打包后逐文件核对 SHA256；所有扩展 JavaScript 模块检查语法。
