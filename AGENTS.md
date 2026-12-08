# 项目记忆

## 项目用途

本目录 `just-dsh-plugins` 专门用于开发各种 DSH(Cordis) 插件。

- 每个子文件夹 = 一个独立的插件。
- 插件开发遵循 DSH 动态 Cordis 插件规范(Host / Client 代码)。

## 目录与命名规范

- 开发一个插件就是新建一个文件夹。
- 文件夹命名必须以 `dsh-` 开头,例如 `dsh-hello`、`dsh-timer`、`dsh-theme`。
- 每个插件文件夹内包含该插件自身的源码、配置与文档,互不影响。
- 每个插件就是一个独立的git仓库, 对应各自的git remote仓库

## 版本号统一规则(发版必读)

本仓库是一个**插件集**,仓库的版本号就是每个插件的版本号,插件本身**不能**有独立的版本号。

- 所有插件 `package.json` 里的 `version` **必须完全一致**,并跟随仓库 `v*` tag 一起发版。
- 发版时整体升级、整体发布:不允许出现某个插件是新版本、其他插件还是旧版本的情况。

举例:假设 C 插件做了改动需要发 v2,而 A、B 仍是 v1 且没有任何更新内容,**A、B 也必须随 C 一起发布 v2**,
即便它们没有任何变更。

## 兼容版本声明(收录 dsh-market 必填)

每个插件必须在自己的 `package.json` 里声明所支持的 dsh 版本,写在 **`engines.dsh`**:

```json
"engines": { "node": ">=18", "dsh": ">=0.2.0-rc.2" }
```

- dsh-market 判定主机兼容性时读的是 `engines.dsh`(也接受 `dsh.engines.dsh`,顶层优先)以及所有
  匹配 `@deepseek-ai/dsh*` 的 `peerDependencies`,多个声明取**交集**。只写一处即可。
- 优先用 `engines.dsh`:npm 只校验 `engines.node` / `engines.npm`,自定义键会被忽略,
  因此不会触发 peer 自动安装,也不会因预发布版本报 `ERESOLVE`。仅当代码里真的
  `import` 了某个 `@deepseek-ai/*` 包时,才额外用 `peerDependencies` 声明该包。
- 范围按 includePrerelease 语义匹配:写 `>=0.2.0-rc.2` 即可命中 `0.2.0-rc.2`、`0.2.1-rc.1`、
  `0.3.0-rc.1` 等后续预发布版本,无需为每个预发布元组另开 `||` 分支。
- 市场数据取自 npm registry 的 `latest` manifest(不是 GitHub 仓库),所以改完必须发新版本
  (推 `v*` tag 触发 `.github/workflows/publish.yml`)才会生效。
- awesome-dsh-plugin 的收录条目 yml **没有**版本字段,不要把版本号写进条目。

