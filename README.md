# just-dsh-plugins

基于 Cordis 思想实现的一组 DSH（DeepSeek Harness）插件。

每个插件是 `plugins/` 下的一个独立文件夹，各自包含源码、配置与文档，互不影响，可以单独安装。

## 插件列表

| 插件 | 说明 |
| --- | --- |
| [`dsh-git-commands`](./plugins/dsh-git-commands) | 在输入框里增加 `/commit` 与 `/push`：提交会话所在仓库的改动、推送当前分支，不经过模型。 |
| [`dsh-show-version`](./plugins/dsh-show-version) | 在侧栏左下角账号按钮右侧垂直居中显示当前 DSH 版本号；DSH 自带的更新按钮等元素出现时自动让位。要求 DSH `>=0.2.2-rc.5`。 |

### dsh-git-commands

给 DSH 加上两个斜杠命令，按 Enter 直接执行 git，结果直接显示在对话里：

- `/commit`：`git add --all` 暂存并提交会话所在仓库的所有改动；不写提交信息时自动生成一条列出改动文件的标题。
- `/commit <提交信息>`：用指定文本作为提交信息。
- `/push`：推送当前分支，首次推送自动设置上游分支，并提示还有多少未提交的改动没有推上去。

命令通过 bash 执行器运行 git，因此继承会话的文件沙箱策略、超时与取消；不在 git 仓库、工作区干净、游离 HEAD、空仓库、缺远程、凭据被拒等情况都会返回说明原因和修复方法的错误行。

详见 [`plugins/dsh-git-commands/README.md`](./plugins/dsh-git-commands/README.md)。

### dsh-show-version

在侧栏左下角**账号按钮的右侧**、垂直居中显示当前 DSH 版本号，例如 `v0.2.2-rc.5`，不用打开设置页就能知道正在跑哪个版本。

- 文字不拦截鼠标，账号菜单照常点击；账号名较长时按钮右侧自动留白，不会压到版本号。
- **DSH 自带元素优先**：账号按钮所在行出现 DSH 自己的元素时（新版本的「更新」按钮、连接中 / 断开 / 已恢复提示），版本号立即隐藏，元素消失后自动恢复，不会和官方 UI 抢位置。
- 侧栏收起成窄条时没有空间，不显示。
- 版本号依次从 `ctx.modules.manifest.release`、`window.__DSH_BOOT__.release`、Electron 的 User-Agent、构建时注入的 `DSH_CLIENT_VERSION` 读取，任一可用即显示。

DSH 没有在账号按钮内部提供插槽，所以插件在 `sidebar.footer.action` 注册一个不占位的锚点，由它定位账号按钮所在行并维护一个自己创建的元素；禁用或卸载时元素与留白都会还原。

要求 DSH `>=0.2.2-rc.5`。

详见 [`plugins/dsh-show-version/README.md`](./plugins/dsh-show-version/README.md)。

## 安装插件

已发布到 npm 的插件，直接按包名安装：

```bash
# Git 提交 / 推送命令插件
dsh plugin --profile desktop add @just-ai/dsh-git-commands

# 侧栏显示 DSH 版本号插件
dsh plugin --profile desktop add @just-ai/dsh-show-version
```

有的插件要求特定 DSH 版本（如 `dsh-show-version` 需要 `>=0.2.2-rc.5`），兼容范围写在各插件 `package.json` 的 `engines.dsh` 里。

开发调试时也可以按本地目录安装（在仓库根目录执行）：

```bash
dsh plugin --profile desktop add ./plugins/dsh-git-commands
dsh plugin --profile desktop add ./plugins/dsh-show-version
```

`--profile` 换成目标 profile（`desktop`、`web` 或其他）。安装后热加载生效，无需重启；在「插件」页可以看到对应条目，卸载时用 `dsh plugin --profile <name> remove <包名>`。

## 开发

每个插件都是纯手写 ESM，没有构建步骤：

```bash
cd plugins/<插件目录>
node --check index.js        # 入口至少过一次语法检查
node --check client.js       # 有 Client 半边的插件再检查一遍
node --test                  # 两个插件都带测试
```

新增插件时在 `plugins/` 下建一个 `dsh-` 开头的文件夹，并在上面的「插件列表」里补一行。

## 许可证

本项目基于 [Apache License 2.0](./LICENSE) 开源。
