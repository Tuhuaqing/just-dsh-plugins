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

## 安装插件

已发布到 npm 的插件，直接按包名安装：

```bash
# Git 提交 / 推送命令插件
dsh plugin --profile desktop add @just-ai/dsh-git-commands
```

开发调试时也可以按本地目录安装（在仓库根目录执行）：

```bash
dsh plugin --profile desktop add ./plugins/dsh-git-commands
```

`--profile` 换成目标 profile（`desktop`、`web` 或其他）。安装后热加载生效，无需重启；在「插件」页可以看到对应条目，卸载时用 `dsh plugin --profile <name> remove <包名>`。

## 开发

每个插件都是纯手写 ESM，没有构建步骤：

```bash
cd plugins/<插件目录>
node --check index.js        # 入口至少过一次语法检查
node --test                  # 有测试的插件（如 dsh-git-commands）
```

新增插件时在 `plugins/` 下建一个 `dsh-` 开头的文件夹，并在上面的「插件列表」里补一行。

## 许可证

本项目基于 [Apache License 2.0](./LICENSE) 开源。
