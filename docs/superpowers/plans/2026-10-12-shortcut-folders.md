# 快捷方式分组实施计划

目标：按参考截图加入可折叠展开的快捷方式分组，并保留原网格、组件、分类、Dock 与 WebDAV 功能。

架构：folder-data.js 负责成员查询与后台分组操作；workspace-data.js 统一排序；folder-ui.js 负责预览、浮层和管理窗口。app.js 仅接入事件与生命周期，model.js 接入校验及操作。

技术：原生 ES 模块、HTML/CSS、Chrome Manifest V3、Node 测试、Playwright。

- [x] 数据回归：在 tests/folders.test.js 使用 `applyOperation(doc, {type: "save-folder", value: {id, name, categoryId, memberIds}})` 验证旧数据迁移、创建、成员字段保持、移动、解散和合并；运行 `node --test tests/folders.test.js` 确认失败。
- [x] 数据实现：新增 folders 集合与 folderId；实现 save-folder、set-folder、dissolve-folder；orderedItems 隐藏有效组内成员并包含分组，Dock 使用全部固定网站；运行 `npm test`。
- [x] 界面回归：新增 tests/folders-browser.mjs，真实创建两站分组、展开、改名、成员移动、拖动合组、Dock、刷新、窄屏；先运行确认缺少入口失败。
- [x] 界面实现：新增 folder-ui.js 与三个对话框，接入管理按钮、右键编辑、网站分组选项、预览与展开；扩展 DockDrag 的中央合组、边缘排序、组内排序、移出操作。
- [x] 同步验收：在 tests/cloud-browser.mjs 加入跨设备分组创建/图片保留/改名/解散验证；执行单元、分组、工作区、Dock、基础浏览器与云回归。
- [x] 审查交付：检查删除/并发/分类归属边界，查看分组桌面和窄屏截图，更新中文 README、验收记录和版本 1.4.0，重新打包并逐文件校验。

当前目录无 Git 仓库，直接更新用户工作目录，不执行提交或创建工作树。用户本次已要求实现，按截图和既有约定推进，不追加设计审批。
