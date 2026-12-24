# WebDAV 同步与提示遮挡修复计划

## 根因与证据

用户截图显示读取远端文件时收到 XML；用户补充首次同步成功。KodBox 公开源码 `plugins/webdav/app.php` 的 `debug()` 在 GET 请求的 User-Agent 含 Chrome 且携带 `kodUserID` Cookie 时，将方法改成 PROPFIND。首次文件不存在可返回 404 并创建文件；已有文件则返回 XML 元数据。

公开源码来源：https://github.com/kalcaddle/kodbox/blob/master/plugins/webdav/app.php 。对用户服务器仅做匿名 GET 读取，返回 401；未获取用户凭据或修改云端。

本地双设备 Chromium 扩展验收加入现有 `kodUserID` Cookie，并模拟上述 GET 转换，修复前同步失败。页面提示作为普通元素放在 body 下，即使提高 z-index 也无法超过 modal dialog 顶层与遮罩；浏览器命中测试已复现提示被挡。

## 修复范围

1. 所有 WebDAV 请求明确使用 `credentials: "omit"`，仍发送配置中的 Basic Authorization，隔离网页登录 Cookie。
2. 收到 XML/HTML 时给出中文诊断，保留本地与远端；不将非 JSON 响应当成文件不存在，不自动覆盖。
3. 全局提示用手动 Popover 进入浏览器顶层，保持不抢焦点、不阻挡操作和自动消失。新弹窗后再次提示重新置于顶层。
4. 连接测试在同步面板内显示持久结果，状态文字提高可读性；窄屏长消息允许换行。
5. 复核首次上传、后续下载、双设备同步、连接结果与桌面/窄屏提示；交付 1.7.1 安装包并核对文件。

这是已有同步与通知功能的错误修复，按用户授权直接实施。真实账号上的最终同步仍由用户在新版中验证。
