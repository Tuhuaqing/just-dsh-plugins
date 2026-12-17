<div align="center">

<img width="100%" src="https://capsule-render.vercel.app/api?type=waving&color=0:6C63FF,50:3F8EFC,100:00D2FF&height=220&section=header&text=Just-dsh-plugins&fontSize=68&fontColor=ffffff&fontAlignY=35&desc=%E8%AE%A9%E4%BD%A0%E7%9A%84DeepSeek%20Harness%E6%9B%B4%E9%A1%BA%E6%89%8B!&descSize=17&descColor=ffffff&descAlignY=58&animation=fadeIn" alt="Just-dsh-plugins — 让你的 DeepSeek Harness 更顺手" />

<br>

**一组开箱即用的 DSH 插件：装上就生效，卸载就干净，不改动 DSH 本身。**

[![dsh-git-commands](https://img.shields.io/npm/v/@just-ai/dsh-git-commands?label=dsh-git-commands&color=4B6EF5)](https://www.npmjs.com/package/@just-ai/dsh-git-commands)
[![dsh-show-version](https://img.shields.io/npm/v/@just-ai/dsh-show-version?label=dsh-show-version&color=4B6EF5)](https://www.npmjs.com/package/@just-ai/dsh-show-version)
[![license](https://img.shields.io/github/license/Tuhuaqing/just-dsh-plugins?color=4B6EF5)](./LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-4B6EF5)](https://github.com/Tuhuaqing/just-dsh-plugins/pulls)

[**30 秒上手**](#30-秒上手) · [**插件一览**](#插件一览) · [**兼容性**](#兼容性) · [**参与共建**](#参与共建)

</div>

---

## 30 秒上手

挑你需要的，复制一行就行：

```bash
# 在聊天框里直接 commit / push，不用切终端
dsh plugin --profile desktop add @just-ai/dsh-git-commands

# 侧栏常驻显示当前 DSH 版本，一眼看清在跑哪个版本
dsh plugin --profile desktop add @just-ai/dsh-show-version

# 最后一条消息打错字了？点复制旁边的编辑图标，原地改完回车重发
dsh plugin --profile desktop add @just-ai/dsh-rewrite
```

安装后热加载生效，**无需重启**。想卸载时把 `add` 换成 `remove` 即可。

---

## 插件一览

| 插件 | 一句话 |
| :--- | :--- |
| **[dsh-git-commands](./plugins/dsh-git-commands)** | 在聊天框输入 `/commit`、`/push`，提交推送一步到位，请求不发给模型，不花 token。 |
| **[dsh-show-version](./plugins/dsh-show-version)** | 侧栏左下角常驻当前 DSH 版本号，DSH 弹出更新按钮时自动让位，永不打架。 |
| **[dsh-rewrite](./plugins/dsh-rewrite)** | 最后一条已发送消息的复制按钮旁多一个编辑图标，原地改完回车重发。 |

### dsh-git-commands

> 改完代码，一句话提交推送。

<img src="./assets/git-commands.svg" alt="在聊天框输入 /commit 与 /push 完成提交和推送" width="620">

不再需要切到终端敲 `git add` —— 直接在对话里完成，结果就显示在聊天流里。仓库干净、游离 HEAD、缺远程、凭据被拒这些情况，它会告诉你**为什么失败、怎么修**，而不是甩一串英文报错。

- 全程走本地 git，**不经过模型**，零 token 消耗
- 继承会话的文件沙箱与超时，按 Esc 就能中断
- 首次 `/push` 自动设置上游分支，不会让你先 `git push -u`

[安装](#30-秒上手) · [详细说明](./plugins/dsh-git-commands/README.md)

### dsh-show-version

> 你到底在跑哪个版本？看一眼就知道。

<img src="./assets/show-version.svg" alt="侧栏左下角账号按钮右侧显示当前 DSH 版本号" width="620">

侧栏左下角账号按钮右侧，静静显示 `v0.2.2-rc.5`。不用再翻设置页找版本号。

- **不抢位置**：DSH 有更新按钮或连接提示时自动隐藏，官方 UI 永远优先
- **不挡操作**：文字不拦截鼠标，账号菜单照常点开
- **不打扰**：账号名太长会自动留白，侧栏收窄时自动退场

[安装](#30-秒上手) · [详细说明](./plugins/dsh-show-version/README.md)

### dsh-rewrite

> 最后一条消息打错字？不用再补一句“我是说……”。

最后一条已发送的纯文本用户消息旁边，复制按钮右侧会多一个同风格的编辑图标。点击后消息变成全宽圆角编辑框，右下角有“取消 / 发送”按钮；回车或点“发送”发送，`Shift+Enter` 换行，`Esc` 或点“取消”还原。

- **原地改**：就在原来的消息气泡里编辑，不弹窗、不跳输入框
- **重跑任务**：回车后从这条消息之前分叉继续，并把改好的文字重新发给模型
- **克制**：不弹 toast、不加多余提示；只对最后一条纯文本用户消息显示

[安装](#30-秒上手) · [详细说明](./plugins/dsh-rewrite/README.md)

---

## 兼容性

| 项 | 要求 |
| :--- | :--- |
| DeepSeek Harness | `>= 0.2.2-rc.5`（`dsh-rewrite` 需要 `>= 0.3.0-rc.3`） |
| Node.js | `>= 18` |
| Profile | `desktop`（换成你的 profile 名即可，如 `web`） |

各插件的准确范围写在自身 `package.json` 的 `engines.dsh` 里，DSH 插件市场也据此判断兼容性。

---

## 为什么不直接改 DSH？

- **可逆**：插件是独立包，卸载后不留痕迹，不影响 DSH 升级
- **守规矩**：通过 DSH 官方扩展点接入，不替换宿主组件；少数需要贴合官方 UI 的地方（如版本号），只维护自己创建的元素，DSH 自带元素永远优先
- **可读**：每个插件源码都很短，没有构建步骤，想知道它干了什么，打开就能读完

---

## 参与共建

- 发现 Bug 或有想法 → [开个 Issue](https://github.com/Tuhuaqing/just-dsh-plugins/issues)
- 想加插件 → 欢迎 [PR](https://github.com/Tuhuaqing/just-dsh-plugins/pulls)，命名以 `dsh-` 开头即可
- 用着顺手 → 点个 ⭐ 就是最好的支持

---

<div align="center">

基于 [Apache License 2.0](./LICENSE) 开源

</div>
