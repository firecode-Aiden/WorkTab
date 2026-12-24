# WorkTab 1.14.0 独立收藏夹同步验收

- `npm test`：106 项通过，含按完整网址合并、同一时间删除优先和重新收藏。
- `npm run test:cloud`：用两个独立 Chromium 配置和本机 WebDAV 夹具验证旧收藏迁移、双向编辑、同网址去重、删除、重新收藏、网址变更、实时更新和自动同步。并发写入收到 `412` 后重新读取，保留两端新增与写入期间的本机修改；远端收藏格式无效时不覆盖该文件。
- `npm run test:favorites`、`npm run test:translation`、`npm run test:sync-indicator`、`npm run test:webdav-redirect`：收藏界面、网页工具、同步状态及下载跳转保护通过。
- `WorkTab.zip` 与 `extension/` 的 54 个文件逐一比对一致，保留可选主机权限。验收未访问真实 WebDAV 服务器。
