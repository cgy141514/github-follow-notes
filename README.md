# GitHub 备注

[![version](https://img.shields.io/badge/version-1.0.1-0969da)](https://github.com/cgy141514/github-follow-notes)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](LICENSE)
[![userscript](https://img.shields.io/badge/userscript-Tampermonkey%20%7C%20Violentmonkey%20%7C%20ScriptCat-orange)](https://github.com/cgy141514/github-follow-notes)
[![安装](https://img.shields.io/badge/点击安装-github--follow--notes.user.js-0969da?logo=javascript)](https://raw.githubusercontent.com/cgy141514/github-follow-notes/main/github-follow-notes.user.js)

给 GitHub 上关注的人写一条备注，过几天再看到这个用户时，能马上想起为什么关注他。

脚本没有后端。备注和 Token 都只保存在浏览器的脚本管理器里。

---

## 目录

- [界面预览](#界面预览)
- [功能](#功能)
- [安装](#安装)
- [如何使用](#如何使用)
- [数据保存在哪](#数据保存在哪)
- [常见问题](#常见问题)
- [兼容性](#兼容性)
- [自行构建](#自行构建)
- [许可证](#许可证)

## 界面预览

| 备注面板 | Issue 里的备注按钮 |
| :---: | :---: |
| ![备注面板](docs/panel.png) | ![Issue 里的备注按钮](docs/issue-note.png) |

## 功能

- **一个面板管理所有备注**：列表里按用户名或备注搜索，改备注、删备注都在一处。
- **同步关注列表**：填好 Token 点「同步」。
- **随手就能改**：在个人主页双击用户名、把鼠标停在用户名上，或者回到面板点「改备注」都可以。
- **讨论区也能看**：在面板设置中打开后，Issue、Pull Request 和 Discussions 里，有备注的用户名旁边会多一个按钮，点开就能看和改。
- **导出和备份**：支持 CSV、JSON、HTML，换浏览器或换电脑时用备份恢复。

## 安装

1. 先装一个脚本管理器，任选一个：[Tampermonkey](https://www.tampermonkey.net/)、[Violentmonkey](https://violentmonkey.github.io/)、[ScriptCat](https://scriptcat.org/) 或 [Greasemonkey](https://www.greasemonkey.net/) 4 以上。国内的话推荐 ScriptCat。

2. 点这里安装脚本：

   ```text
   https://raw.githubusercontent.com/cgy141514/github-follow-notes/main/github-follow-notes.user.js
   ```

   如果浏览器没有自动弹出安装页，就把 `github-follow-notes.user.js` 下载下来，拖进脚本管理器的新建脚本页面。

3. 打开 GitHub，点脚本管理器图标里的「打开备注面板」。

## 如何使用

### 同步关注列表

同步需要一个 GitHub Token。用经典 Token 的话，只勾 `read:user` 就够了。

在面板的 Token 输入框里粘贴并保存，然后点「同步」。同步完成后，面板会显示关注人数、备注人数。

如果暂时不想弄 Token，也可以在右上角⚙️里选择「导入关注列表」，导入一个 `following.txt`。文件里每行写一个用户名就行，带 `@` 或完整主页链接也可以。

### 添加备注

有两种方式：

- 进入该用户主页，双击用户名，输入备注后保存。
- 打开备注面板，在列表里点「改备注」。

删除备注只会清空备注内容，不会把这个用户从列表里删掉。

### 在 Issue / PR / 讨论区显示备注

打开备注面板，点右上角⚙️，打开「备注按钮」。

之后在 Issue、Pull Request 和 Discussions 的评论头部，有备注的用户名旁边会出现一个备注按钮。点一下会弹出输入框，可以直接改或清除备注，不会跳转到对方主页。

这个功能默认是关的。

### 导出和备份

面板右上角⚙️里有这些选项：

- 导出 CSV、JSON 或 HTML。
- 导出备份。
- 导入备份。

**导出的文件里不会包含Token。**

## 数据保存在哪

全部保存在你当前浏览器的脚本管理器里，不会上传到任何服务器。

脚本只会访问 `https://api.github.com`，用来读取你的关注列表。

## 常见问题

**同步失败了怎么办？**

先看面板里的提示。常见原因是 Token 没填、Token 失效，或者 Token 没有 `read:user` 权限。也可以重新生成一个 Token 再试。

**为什么在 Issue 里看不到备注按钮？**

先确认设置里的「备注按钮」已经打开，并且这个人在备注面板里确实有备注。没有备注的人不会显示按钮。

**会不会把我的备注或 Token 传出去？**

不会。备注和 Token 都只存在本地；导出和备份文件里也不会带 Token。

## 兼容性

| 环境 | 情况 |
| --- | --- |
| Chrome / Edge | ✅ 主要在这个组合下使用 |
| Firefox | ✅ 用的是通用接口，没单独测过 |
| Tampermonkey | ✅ |
| Violentmonkey | ✅ |
| ScriptCat | ✅ |
| Greasemonkey 4 以上 | ✅ 走 `GM.*` 接口 |

## 自行构建

项目没有构建步骤，直接编辑 `github-follow-notes.user.js` 就行。

提交前可以先检查一下语法：

```bash
node --check github-follow-notes.user.js
```

遇到问题可以开 Issue；想改代码也欢迎提交 Pull Request，具体约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。安全问题请按 [SECURITY.md](SECURITY.md) 里的方式私下报告。

## 许可证

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE) [MITNC-1.1](LICENSE)

本项目采用 MIT + No Capture License（MITNC-1.1，© 2026 cgy141514）。`NC` 指 No Capture，不是非商用许可；对非排除方仍可自由商用、修改与分发。该许可为源码可得（source-available）许可，非 OSI 开源许可，GitHub 显示为 `Other`。完整条款见 [LICENSE](LICENSE) 与 [上游说明](https://github.com/the-shop/mitnc/tree/v1.1)。
