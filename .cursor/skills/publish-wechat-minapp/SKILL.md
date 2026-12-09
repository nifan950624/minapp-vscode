---
name: publish-wechat-minapp
description: >-
  发布 WeChat Minapp WXML 扩展。用户说「发布」「发版」「发布插件」「发布到市场」时，先 diff 上一版到当前的改动，再升版本、更新 README 与 CHANGELOG、提交并推送到 main。tag、Release 和 Marketplace 只由 .github/workflows/deploy.yml 创建。仅在本仓库使用。
---

# 发布 WeChat Minapp WXML

只在本仓库（`wechat-minapp-vscode-plugin`，远程 `nifan950624/minapp-vscode`）执行。其他项目说「发布」时不要套用这份步骤。

「发布」就是授权完成本流程，包括提交和推送到 `main`。不要再询问要不要提交或推送。`升级`、`改 CHANGELOG`、`提交`单独出现时，只做被点名的那一步。

按顺序做。任一步失败就停，不要推送。不要在本地建 tag，不要 `git push --tags`，不要本地执行 `vsce publish`，不要发布到 Open VSX，不要读取或复用访问 token。

## 1. 取出上一版

```bash
git fetch origin main --tags
git rev-parse --abbrev-ref HEAD
git show HEAD:package.json
git ls-remote origin 'refs/tags/v*'
git status --short
```

当前分支必须是 `main`。不是 `main` 时停下来说明，不要合并，也不要把别的分支推到 `main`。

上一版 = `HEAD:package.json` 的 `version`。工作区里的版本已经更高时，上一版仍然取 HEAD，不要把工作区版本当成上一版。

## 2. Diff 这一版改了什么

基线优先用 tag `v<上一版>`。没有这个 tag 时，用 `package.json` 里第一次出现该版本号的提交：

```bash
git diff v<上一版> -- . ':!dist' ':!*.vsix' ':!node_modules' ':!.cache'
git diff v<上一版> --stat
```

没有 tag 时把 `v<上一版>` 换成那次提交。未提交的改动用 `git diff HEAD` 和未跟踪文件补上。

先根据这份 diff 列出「上一版 → 即将发布的版本」的行为差异，再写文件。条目写用户能感知的变化，不写文件名清单。没有源码或文档行为变化、只有版本号本身时，不要发布。

## 3. 决定新版本

用户给了版本号就用那个版本。否则在 `package.json` 当前版本上加补丁号。

工作区版本已经高于 HEAD，且 `CHANGELOG.md` 顶部已经是这个版本时，不要再加一号，沿用工作区版本。

发布前用和 `deploy.yml` 相同的判定看远程 tag：

```bash
git ls-remote origin "refs/tags/v<新版本>"
```

已有这个 tag 时再加一个补丁号。`deploy.yml` 发现 tag 指向别的提交会失败并提示换版本。

## 4. 写版本和说明

三处版本相同：

- `package.json` 的 `version`
- `package-lock.json` 顶部的 `version`，以及 `packages[""].version`。只改这两处
- `CHANGELOG.md` 第一段标题

`CHANGELOG.md` 新版本放在最上面。下划线长度与标题相同。第一行必须匹配 `^[0-9]+\.[0-9]+\.[0-9]+ /`，因为 Deploy 用它截取 Release 正文：

```markdown
X.Y.Z / YYYY-MM-DD
==================
* 功能: 来自第 2 步 diff 的新能力
* 修复: 来自第 2 步 diff 的修复
* 构建: 来自第 2 步 diff 的发布或工程变更
```

日期用当天，时区 Asia/Shanghai。没有对应类型就省略该条。已发布的旧段落保持原样。上一版标题仍是 `unreleased`，但该版本已经有 tag 时，只补上发布日期，再为新版本另起一段。

行为有变化时，同步 `README.md` 里对应小节。`开发与发布`的示例 tag 改成新版本。不要改 `displayName`、扩展 ID、命令前缀 `minapp-vscode.*`。

## 5. 提交前核对

有 `src/` 改动时运行 `npm run test-compile`。Deploy 使用 Node 20，依次执行 `npm install`、`npm run test-compile`、`npm run test:references`、`npm run build:vsix`。类型检查失败就停。

核对：

- 新版本高于上一版
- 三处版本一致
- `CHANGELOG.md` 第一段就是这份 diff 的说明
- 这次提交包含 `package.json`。`deploy.yml` 的 `paths` 只监听 `package.json`，不改版本号的推送不会触发发布
- 不提交 `dist/`、`*.vsix`、`.cache/`、`node_modules/`、密钥或 token

## 6. 提交并推送 main

按 Conventional Commits 写提交说明，放进 HEREDOC。不要改 git config，不要 `--no-verify`，不要 `--force`。

```bash
git push origin HEAD
```

推送的是 `main` 上的新提交。tag 由工作流创建，不在这一步创建。

## 7. 推送之后由 deploy.yml 完成

对照 `.github/workflows/deploy.yml` 向用户说明将发生的事，不要自己重做：

1. 触发条件是推送到 `main` 且这次改了 `package.json`，或手动运行 Deploy。普通发布不走 `workflow_dispatch`，也不要另推 tag。
2. `prepare` 用推送前的提交（`github.event.before`）读上一版 `package.json`。版本相同则跳过发布。没有可比较的上一提交也跳过。
3. 版本变化后，若远程已有 `v<版本>` 且不指向这次提交，工作流失败。
4. `deploy` 在 `should_release` 为 true 时运行：Node 20、安装依赖、类型检查、验证原生查找，打包 `wechat-minapp-vscode-plugin-<版本>.vsix`。安装包带上依赖 `@vscode/ripgrep-universal`。
5. `awk` 只取 `CHANGELOG.md` 第一段作为 Release 说明。
6. `softprops/action-gh-release` 在这次提交上创建 tag `v<版本>`、同名 Release，并附上 vsix。这就是自动打 tag。
7. `npx @vscode/vsce publish` 用 Secret `VSCE_PAT` 把该 vsix 发到 VS Code Marketplace。
8. 同一 `deploy` 并发组不会互相取消。后一次推送会等前一次。

同一轮推送还会跑 `.github/workflows/ci.yml`（类型检查、打包、上传构件）。市场上架只由 Deploy 完成。

完成后告知：上一版、新版本、diff 归纳出的变更、提交哈希，以及 `https://marketplace.visualstudio.com/items?itemName=nifan950624.wechat-minapp-vscode-plugin`。Actions 仍在跑时直接给出页面，不要空等。
