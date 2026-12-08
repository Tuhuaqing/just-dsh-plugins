# dsh-show-version

在 DeepSeek Harness 侧栏**左下角账号按钮的右侧**、垂直居中显示当前 DSH 版本号（如 `v0.2.2-rc.5`）。

要求 DSH `>=0.2.2-rc.5`（`package.json` 的 `engines.dsh`）。

## 行为

- 版本号依次从 `ctx.modules.manifest.release`、`window.__DSH_BOOT__.release`、Electron 的 User-Agent、构建时注入的 `DSH_CLIENT_VERSION` 读取，任一可用即显示，即当前页面连接的 DSH 发行版本。
- 文字不拦截鼠标，账号菜单照常点击；账号名较长时按钮右侧自动留白，不会压到版本号。
- **自带元素优先**：账号按钮所在行里只要出现 DSH 自己的元素（新版本“更新”按钮、连接中/断开/已恢复提示），版本号立即隐藏，元素消失后恢复显示。
- 侧栏收起成窄条时没有空间，不显示。

## 实现

DSH 没有在账号按钮内部提供插槽，所以插件在 `sidebar.footer.action` 注册一个不占位的锚点，由它定位到设置区域所在行，并只维护一个自己创建的元素（外加账号按钮的 `padding-inline-end`）。卸载或禁用插件时这两处都会还原。

## 安装

在 **设置 → 插件 → 添加插件** 中选择本目录，或发布到 npm 后按包名安装。发布方式：推送 `v*` tag，触发 `.github/workflows/publish-dsh-show-version.yml`。

## 测试

```sh
npm test
```
