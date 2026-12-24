# 分组预览交互验收

## 变更

- 折叠分组前四个预览图标是独立网站链接；点击直接访问网站，沿用新标签页设置。
- 卡片空白、名称和网站数量区域打开分组弹窗；管理按钮仍编辑分组。
- 图标增加独立圆角底框、描边、阴影、悬停与键盘聚焦反馈。保留原图标颜色与透明属性。
- 图标链接与分组展开按钮使用兄弟结构，避免交互元素嵌套。拖动预览图标仍移动整个分组；Dock 仍整体展开。

## 验证结果

- `npm test`：95 项通过，0 项失败。
- `npm run test:folders`：通过。验证真实点击新标签页与当前页网站跳转、弹窗不误开、空白/名称/数量展开、键盘 Space 展开与 Enter 打开网站、空分组、四图标上限、320/390/768px 卡片边界，以及创建/编辑/移出/解散/分类/刷新/排序/Dock。
- `npm run test:drag-folder`：通过。图标重叠成组、边缘排序、高亮提示与刷新持久化正常。
- `npm run test:transparent-icon`：通过。透明属性、PNG alpha、保存刷新、Dock、分组预览和弹窗显示正常。
- 截图已逐张检查：两图标、四图标和 390px 窄屏均显示完整，图标边界清晰。
- 新增测试先在原实现上失败：预览网站链接数量为 0，预期为 2；实现后通过。

测试网站使用本地路由响应，验证浏览器真实导航，不依赖第三方网站在线状态。

## 交付

更新 `extension/ui.js`、`extension/styles.css`、`tests/folders-browser.mjs`、`README.md` 和 `WorkTab.zip`。设计、计划和验收文件均为中文。当前工作区没有 Git 元数据。

压缩包逐文件 SHA256 比对通过，43 个文件与 extension 源文件完全一致。预览截图保存在 `docs/folder-preview-links.png`、`docs/folder-preview-four.png` 和 `docs/folder-preview-mobile.png`。
