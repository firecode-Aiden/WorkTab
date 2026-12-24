# 待办管理界面实施计划

**目标：** 按截图改造待办弹窗，并实现日期筛选、跨列表搜索、列表管理与完成事项清理。

**架构：** 独立 `todo-data.js` 和 `todo-ui.js`，模型统一校验与串行操作；专用 CSS 大型双栏界面。当前会话逐项执行，无 Git 提交。

## 数据任务

- [x] `tests/todos.test.js` 先测试旧待办归属日常计划、日期合法性、默认列表、视图查询与计数。
- [x] 先测试保存/改名/删除列表、最后列表保护、最新记录修改、清理只删除仍完成的快照事项、并发删除列表的恢复。
- [x] 执行 `node --test tests/todos.test.js` 确认失败，再实现 `todo-data.js` 与 `model.js` 扩展。
- [x] 验证新增单元测试通过，现有默认、合并及备份测试兼容。

## 界面任务

- [x] 创建 `tests/todos-browser.mjs` 测试真实扩展，先检查双栏布局未存在。
- [x] 替换 `newtab.html` 待办弹窗，新增列表与事项编辑对话框，引入 `todo.css`。
- [x] 创建 `TodoUI`，连接保存、日期、搜索、导航、统计、完成显隐、清理确认、列表管理与大小切换。
- [x] 连接 `app.js` 页面重绘与待办/Dock 入口，移除原待办监听；`ui.js` 仅保留卡片摘要。
- [x] 执行 `npm run test:todos` 检查交互、刷新、跨标签页更新、窄屏与截图。

## 交付任务

- [x] 执行 `npm test`、`npm run test:browser`、`npm run test:cloud` 检查回归与同步。
- [x] 按 simplify 技能整理新增代码，按 requesting-code-review 技能独立审查并处理问题。
- [x] 更新版本 1.9.0、README、验收记录；生成并核对 `WorkTab.zip`。

