# WXML - Language Service

微信小程序的 WXML 语言服务。补全、跳转、格式化，以及组件和页面的创建、重命名、引用查找。

[![CI](https://github.com/nifan950624/minapp-vscode/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/nifan950624/minapp-vscode/actions/workflows/ci.yml)
[![Deploy](https://github.com/nifan950624/minapp-vscode/actions/workflows/deploy.yml/badge.svg)](https://github.com/nifan950624/minapp-vscode/actions/workflows/deploy.yml)
[![Visual Studio Marketplace](https://img.shields.io/visual-studio-marketplace/v/nifan950624.wechat-minapp-vscode-plugin?color=brightgreen&label=Marketplace)](https://marketplace.visualstudio.com/items?itemName=nifan950624.wechat-minapp-vscode-plugin)
![Marketplace Installs](https://img.shields.io/visual-studio-marketplace/i/nifan950624.wechat-minapp-vscode-plugin)

本仓库是 [wx-minapp/minapp-vscode](https://github.com/wx-minapp/minapp-vscode) 的 fork。上游由 [Mora](https://github.com/qiu8310) 创建，后由 [iChenLei](https://github.com/iChenLei) 维护。这个 fork 由 [nifan950624](https://github.com/nifan950624) 继续维护，问题请提到 [本仓库的 Issues](https://github.com/nifan950624/minapp-vscode/issues)。许可证仍是 MIT。

更新记录见 [CHANGELOG.md](./CHANGELOG.md)。

## 语言

工作区里有 `project.config.json` 或 `app.wxss` 时，插件按小程序项目启用。

| 语言 | 文件 | 说明 |
| --- | --- | --- |
| `wxml` | `.wxml` | 模板、补全、跳转、诊断、格式化 |
| `wxml-pug` | `.pug`、`.wpug` | Pug 模板上的小程序补全 |
| `javascript` | `.wxs` | 语法沿用 JavaScript |
| `css` | `.wxss` | 语法沿用 CSS |
| `jsonc` | `.cjson` | 带注释的 JSON |

Vue 单文件组件里，`<template>` 可以声明小程序模板，见下文 [Vue 与 Pug](#vue-与-pug)。

## 组件和页面

资源管理器、编辑器和编辑器标签上的右键命令都收在「WXML」里。资源管理器里可以：

| 命令 | 作用 |
| --- | --- |
| 创建小程序组件 | 建 `名字/名字.*` 四件套，使用 Component 模板，并打开脚本 |
| 创建小程序页面 | 同样建四件套。可选 Page API 或 Component API，并把页面路径写入 `app.json` 的 `pages` |

后缀由配置决定，默认 `wxml` / `js` / `wxss`。

```jsonc
{
  "minapp-vscode.wxmlExtname": "vue", // wxml、vue、wpy
  "minapp-vscode.jsExtname": "ts", // js、ts、coffee
  "minapp-vscode.cssExtname": "less" // wxss、css、less、scss、sass、styl
}
```

页面路径是相对小程序根目录的 posix 路径，不带前导斜杠。名字不能为空，也不能包含斜杠或 `..`。

其他文件命令：

| 命令 | 出现位置 | 作用 |
| --- | --- | --- |
| 提取为自定义组件 | 编辑器里 wxml 的「WXML」 | 在同目录生成组件四件套，用 `<名字></名字>` 替换选区，并在当前 json 写入 `./名字` |
| 重命名小程序组件或页面 | 资源管理器的「WXML」 | 改同组文件，并更新 json、wxml、样式里的路径。`index.*` 会连同所在文件夹一起改 |
| 查找用法 | 资源管理器、编辑器标题的「WXML」 | 在 References 视图里列出谁引用了这个文件或目录 |

重命名会拒绝 `app` 这组文件。引用先按旧路径解析，再写成新的相对路径，然后才移动文件。提取出的组件名需匹配 `/^[a-z][a-z0-9_-]*$/`。

## 查找用法

会收集这些静态引用：

- json 里的 `usingComponents`
- `app.json`、`module.config.json` 里的页面路径、`pagePath`、`entryPagePath`
- wxml 的 `import`、`include`、`wxs` 的 `src`
- wxss / css / less / scss 的 `@import`
- js / ts 里的静态 `import`、`export from`、`require`

不带后缀的组件路径，会把同名的 `js`、`ts`、`wxml`、`json` 和样式文件视为同一个组件。目录只显示目录外面的用法。字符串拼接出来的路径不会出现。

忽略路径直接用编辑器的 `search.exclude`。`node_modules`、`miniprogram_npm`、`dist`、`.git`、`coverage` 另外默认忽略。

查找用法使用开源包 `@vscode/ripgrep-universal` 里的 ripgrep，无需安装 `rg`。一份安装包包含各平台程序，远程工作区使用远程端对应的程序。

## 补全

标签、属性和文档片段来自微信官方文档，由 [minapp-generator](https://github.com/wx-minapp/minapp-generator) 生成。

- 输入 `<` 补全标签。Pug 从标签名开头就能触发。
- 空格补全当前标签的属性。已有属性会收窄候选，例如 `picker` 的 `mode` 不同，后面的属性也不同。
- 有枚举值的属性，在值里面补全。
- `class` 读取同名样式文件里的类名，包括 `/** */` 文档。`@import` 进来的文件不会展开。全局样式用 `minapp-vscode.globalStyleFiles` 指定，例如 `["src/app.wxss"]`。sass 的缩进语法不支持。
- 自定义组件来自同名 json 的 `usingComponents`，排在内置标签前面，并带上组件属性说明。npm 包会到 `miniprogram_npm` 和 `node_modules` 里找。
- 内置 snippet：`swiper`、`icon`、`button`、picker、`checkbox-group`、`radio-group` 等。可用 `minapp-vscode.snippets` 覆盖，只写 key 和 body。
- 支持 [Emmet](https://docs.emmet.io/cheat-sheet/)。

`usingComponents` 里写相对路径、绝对路径或包名时，都可以补到组件。包名会沿 json 所在目录向上找 `miniprogram_npm` 和 `node_modules`。

## 插值、事件和 wxs

`{{}}` 按一段 JavaScript 表达式索引，而不是整段交给 JS 语言服务。数据来自同名脚本的 `data` 和 `properties`，包括 `{ type, value }` 以及 `data() { return {} }`。

可以索引：

- `orderInfo.orderState`、`list[0].name`、`list[index].name`
- `wx:for` 的 item 和 index。item 能跳到被遍历的数组；默认的 `index` 没有脚本位置，不跳转
- 三元、加减和括号。运算符会切开左右两边
- `<wxs module="util">` 或 `src` 指向的模块。`util.` 补全导出函数，函数名跳到 wxs 定义
- 函数参数，包括参数本身又是一次 wxs 调用：`util.show(tools.pick(orderInfo.orderState), flag)`。参数里的 `module.member` 如果不是 wxs 导出，仍按数据字段继续查找

wxs 函数没有返回类型。`util.show(orderInfo).title` 里的 `title` 不会跳，也不会误跳到 data 里的同名字段。

事件属性 `bind`、`catch`、`capture-bind`、`capture-catch`、`mut-bind`，以及 `@`、`v-on:`，按同名脚本里的方法补全、跳转和查找引用。脚本可以写成 `Page<IData, ICustom>`，方法可以是 `async` 或带返回类型。`bindtap="{{flag ? onTap : onCancel}}"` 这种写法也可以。同名 data 字段不会被当成事件处理函数。光标在 `{{}}` 的数据路径上时，仍走数据补全。

点击 wxml 标签名，跳到 json 的 `usingComponents`，再进组件的 wxml。属性名跳到组件的 properties。`wxs` 的 `src` 跳到对应文件。

## 诊断和配置提示

wxml、wxss 里路径无效时会画波浪线。less / scss / css 只有旁边存在同名模板时才检查。

| 情况 | 处理 |
| --- | --- |
| `import` / `include` 不是 wxml | 提示文件类型不对 |
| `wxs` 的 `src` 不是 `.wxs`、`.js`、`.ts` | 提示文件类型不对 |
| 相对路径或绝对路径找不到文件 | 提示路径无效 |
| wxss 里的包导入找不到 | 提示。less / scss 的 `@import "weui"` 不报 |
| 引入的就是小程序根目录上的 `app.wxss` | 提示多余，并提供删除 |

事件名可以补进同名脚本，class / id 可以补进组件样式或 `app` 样式。这些修复在代码操作里，不会在弹出列表时写文件。

`app.json`，以及 `pages`、`page`、`components`、`component` 目录下的 json，带有小程序配置的补全和校验。json 修改尽量保留注释。

## 链接、高亮和格式化

`src` 会链到存在的文件。额外属性名放在 `minapp-vscode.linkAttributeNames`，设成 `[]` 就关闭。图片等相对路径可以用 `minapp-vscode.resolveRoots` 指定查找根，默认包含 `node_modules` 和 `src`。

`{{}}` 高亮默认关闭。`minapp-vscode.disableDecorate` 设为 `false` 才开启，颜色用 `minapp-vscode.decorateType`。`decorateComplexInterpolation` 为 `false` 时只高亮单个变量，表达式保持原色。匹配用的是正则，Pug 注释里的变量也可能被染上。

格式化默认使用内置 wxml 格式化。切换工具后需要重开窗口。`prettyHtml` 和 `prettier` 会读项目里的 Prettier 配置和 `.editorconfig`，它们按 HTML 理解模板，和 wxml 不完全一致。

```jsonc
{
  "minapp-vscode.wxmlFormatter": "wxml",
  "minapp-vscode.formatMaxLineCharacters": 100,
  "minapp-vscode.reserveTags": ["wxs"]
}
```

`jsBeautifyHtml` 可以写成 `"useCodeBuiltInHTML"`，这时读取 VS Code 的 `html.format.*`。

```jsonc
{
  "minapp-vscode.wxmlFormatter": "jsBeautifyHtml",
  "minapp-vscode.jsBeautifyHtml": {
    "wrap_attributes": "force",
    "indent_size": 2,
    "void_elements": "image,input,video"
  }
}
```

```jsonc
{
  "minapp-vscode.wxmlFormatter": "prettyHtml",
  "minapp-vscode.prettyHtml": {
    "tabWidth": 2,
    "printWidth": 100,
    "wrapAttributes": false
  }
}
```

```jsonc
{
  "minapp-vscode.wxmlFormatter": "prettier",
  "minapp-vscode.prettier": {
    "tabWidth": 2,
    "printWidth": 100,
    "singleQuote": false
  }
}
```

`minapp-vscode.disableFormat` 为 `true` 时关闭本插件的格式化。

## Vue 与 Pug

`<template>` 上：

- `lang` 取 `wxml` 或 `pug`。框架不允许 `lang` 时可以改用 `xlang`，这时 Vue 自己的补全也会出现。
- `minapp` 取 `native`、`wepy`、`mpx`、`mpvue`，默认 `mpvue`。

```html
<template lang="wxml" minapp="native"></template>
<template lang="pug" minapp="mpvue"></template>
```

非小程序项目如果被关联成了 `wxml-pug`，在该工作区把 `.pug` 关联回 `pug` 即可。

## 配置一览

| 配置 | 默认 | 作用 |
| --- | --- | --- |
| `disableCustomComponentAutocomponent` | `false` | 关闭自定义组件补全 |
| `showSuggestionOnEnter` | `false` | 回车也触发补全，改完要重开窗口 |
| `wxmlQuoteStyle` | `"` | 补全生成的引号 |
| `pugQuoteStyle` | `'` | Pug 补全生成的引号 |
| `documentSelector` | `["wxml"]` | 额外启用本插件的语言 id |
| `styleExtensions` | wxss、css、less、scss、sass、styl | class 补全要查找的样式后缀 |
| `globalStyleFiles` | 空 | 额外参与 class 补全的样式文件 |
| `selfCloseTags` | icon、input、image 等 | 补全时生成自闭合标签 |
| `snippets` | 内置一组 | 自定义 snippet，同名 key 覆盖内置 |
| `disableAutoConfig` | `false` | 启动时会写入文件关联；成功后插件会把它设为 `true` |
| `sass` | 空 | 解析 scss / sass，供 class 补全使用 |

## 没有补全时

看编辑器右下角的语言，不要只看后缀。需要是 `wxml`、`wxml-pug` 或带了小程序 template 的 `vue`。安装或升级后重开一次窗口。

## 开发与发布

```bash
npm install
npm run watch
npm run test-compile
npm run build:vsix
```

`npm run build:vsix` 打出一份 VSIX，并带上 `@vscode/ripgrep-universal`。

把 `package.json` 的 `version` 和 `CHANGELOG.md` 顶部版本对齐，推送到 `main`。版本号相对上一次提交有变化时，GitHub Actions 会自动打 `v` 前缀 tag（例如 `v2.4.19`），做类型检查、打包 VSIX，创建 GitHub Release，并发布到 VS Code Marketplace。也可以在 Actions 里手动跑 Deploy。手动推送的 tag 若和 `version` 不一致，发布失败；这个版本已经在别的提交上打过 tag 时也会失败。

Marketplace 发布使用仓库 Secret `VSCE_PAT`。在 Azure DevOps 创建 Personal Access Token，范围选 Marketplace 的 Manage，然后加到这个 GitHub 仓库的 Actions secrets。发布者账号是 `nifan950624`，扩展 ID 是 `nifan950624.wechat-minapp-vscode-plugin`。
