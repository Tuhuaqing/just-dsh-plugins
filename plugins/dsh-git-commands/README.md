# dsh-git-commands

为 DeepSeek Harness 的输入框增加 `/commit` 与 `/push` 两个斜杠命令：在会话所在仓库中暂存并提交改动、推送当前分支。命令由 Host 插件直接处理，**请求不会发给模型**，结果直接渲染在对话里。

## 功能

| 命令 | 行为 |
| --- | --- |
| `/commit` | `git add --all` 暂存会话所在仓库的全部改动并提交；不写提交信息时自动生成标题（如 `chore: update 3 files`），正文逐行列出改动文件。未跟踪目录会展开成具体文件，计数是文件数而不是文件夹数。 |
| `/commit <提交信息>` | 用指定文本作为提交信息，其余同上。引号、反引号、`$HOME` 等字符按字面量传递。 |
| `/push` | 推送当前分支。已有上游时执行 `git push`；首次推送执行 `git push --set-upstream <remote> <branch>`。不带参数，也不会替你创建提交。 |

两个命令都在**会话的当前工作目录**里执行 `git`（通过 `ctx.shell`，即 bash 工具的同一个执行器），因此：

- 继承会话的文件沙箱策略：`read-only` 会话会直接报“文件被沙箱拒绝”，而不是偷偷写入；
- 继承执行器的超时与取消：按一次 Esc 就能停掉正在跑的 `git push`；
- 失败时分类提示：不在仓库中、工作区干净、游离 HEAD、仓库还没有提交、缺远程、凭据被拒、远程有别人的提交、hook 失败、超时。

结果文本是“结论 + 诊断 + 修复方法”的多行格式，对话行可以展开查看完整内容。例如推送被远程拒绝时：

```
git push main failed: ! [rejected] main -> main (fetch first)
error: failed to push some refs to '/path/remote.git'
The remote has commits that are not in this branch. Pull them (git pull --rebase) and run /push again.
```

## 安装

从本地目录安装（本插件目前只在仓库内维护、未发布到 npm）：

```bash
# 在仓库根目录执行；profile 换成自己的（desktop / web ...）
dsh plugin --profile desktop add ./plugins/dsh-git-commands
```

发布到 npm 后可直接：

```bash
dsh plugin --profile desktop add @just-ai/dsh-git-commands
```

安装后在 dsh 中热加载生效，无需重启；「插件」页会出现「Git 提交与推送命令」，输入 `/` 即可看到两条命令。

## 目录结构

```
dsh-git-commands/
├── package.json        # 声明 dsh.bundle.patch、导出与文件清单
├── cordis.patch.yml    # 挂载条目（insert：id + 包名）
├── index.js            # Host 半边：export { name, inject, apply }，注册两条命令
├── git.js              # 纯 git 逻辑：暂存/提交/推送、默认提交信息、错误归类
├── locale/             # 插件管理页的标题与说明（en / zh）
├── icon.svg            # 插件图标
└── test/               # node:test 用例（纯逻辑 + 真实 ctx 接线）
```

`git.js` 不 import 任何 DSH 包，所有 git 调用都走注入的 `run` 回调，因此可以脱离 Host 直接测试。

## 工作原理

- **命令注册**：`ctx.commands.register({ name, description, input, handler })`，注册在插件上下文里，插件卸载 / 重新加载时自动消失。handler 返回 `{ kind: 'success' | 'error', text }`，由对话区直接渲染。
- **定位仓库**：`ctx.workingDirectory.ensure(agent, signal)` 取会话当前目录，`git rev-parse --show-toplevel` 找到仓库根；之后所有 git 调用都以仓库根为工作目录，路径相对仓库。
- **执行**：`ctx.sandboxPolicy.resolve({ session })` 取会话的文件策略，连同超时、取消信号一起交给 `ctx.shell.resolve()` / `ctx.shell.execute()`；`onExpiry: 'kill'` 保证超时后进程被结束。
- **默认提交信息**：只有一个文件时用 `chore: update <文件名>`，多个文件时用 `chore: update <N> files`，正文最多列 20 条路径，其余显示为 `... and M more`。
- **首次推送**：用 `rev-parse @{u}` 判断是否已有上游；没有就加 `--set-upstream`，有上游时不改写跟踪关系（除非配置里显式指定了 `remote`）。

## 配置

在 bundle 行的 `config` 里配置，全部可选：

| 键 | 默认值 | 说明 |
| --- | --- | --- |
| `commitTimeoutMs` | `120000` | 单次 `/commit` 的 git 调用超时（毫秒）。 |
| `pushTimeoutMs` | `300000` | 单次 `/push` 的 git 调用超时；慢网络下比提交更长。 |
| `remote` | 分支的上游远程，否则 `origin` | `/push` 推送的目标远程。不填则优先用分支自己的上游。 |
| `sandboxed` | `true` | 设为 `false` 时不再把会话文件策略传给 git。 |

```yaml
- insert:
    - id: git-commands
      name: '@just-ai/dsh-git-commands'
      config:
        remote: origin
```

## 限制

- `/commit` 是全量暂存，包括未跟踪文件与删除；不支持部分暂存，需要时用终端的 `git add -p`。
- `/push` 不创建提交，只会提示“还有 N 处未提交改动没有推上去”。
- 会话目录不在 git 仓库中时只报错，不会自动 `git init`。
- git hook 正常执行，hook 失败则命令失败。
- 输入框命令菜单里的描述来自 Host 命令目录，固定为英文（客户端的本地化表只覆盖内置命令）；插件管理页的标题与说明是中英双语的。

## 开发

```bash
cd plugins/dsh-git-commands
node --test        # 或 npm test
```

用例全部基于真实 git：在系统临时目录里建一次性仓库（可能还有 bare 远程），覆盖提交信息生成、引用安全、上游设置、推送被拒、游离 HEAD、空仓库、配置透传、取消等场景，跑完自动清理。

## 许可证

与仓库根一致，[Apache License 2.0](../../LICENSE)。
