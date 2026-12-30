<p align="center">
  <picture>
    <source srcset="docs/assets/readme/hero-dark.webp" media="(prefers-color-scheme: dark)">
    <img src="docs/assets/readme/hero.webp" alt="简境Office — 简约、专注、本地优先的开源 AI 办公套件" width="100%">
  </picture>
</p>

<h1 align="center">简境Office</h1>

<p align="center"><b>以简驭繁，让文档创作回归纯粹。</b><br>
一套完全开源、本地优先的桌面办公套件，面向文档、表格、演示、PDF、Markdown 与 HTML 的统一编辑体验。</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0"></a>
  <a href="https://github.com/zhong228/JianjingOffice/releases/latest"><img src="https://img.shields.io/github/v/release/zhong228/JianjingOffice" alt="Latest release"></a>
  <a href="https://github.com/zhong228/JianjingOffice/stargazers"><img src="https://img.shields.io/github/stars/zhong228/JianjingOffice?style=flat" alt="GitHub stars"></a>
  <a href="README.en.md"><b>English</b></a> ·
  <a href="#快速开始"><b>快速开始</b></a> ·
  <a href="#功能特性"><b>功能特性</b></a> ·
  <a href="#参与开发"><b>参与开发</b></a>
</p>

---

## 关于JianjingOffice

**简境Office（JianjingOffice）** 是一个独立演进的开源办公软件项目，目标是提供一套轻量、克制、可自主掌控的桌面办公工具：

- **本地优先**：文档在你的设备上打开、编辑与保存，不依赖云端账号，也不强制绑定任何在线服务。
- **格式兼容**：直接读写 `.docx`、`.xlsx`、`.pptx`，并支持 PDF、Markdown、HTML 与白板；仅重写实际修改的部分，尽量保留原有格式与兼容性。
- **自带 AI 能力**：可在设置中接入你自己的模型服务商（OpenAI、Anthropic、Gemini、DeepSeek、Kimi、GLM、Qwen、本地兼容端点等），不设置平台账号、不消耗平台积分。
- **可选云同步**：默认使用本机同步文件夹，零配置；需要跨设备时可在设置页用手机号验证码直连光鸭云盘（免装客户端、免费 2TB），也支持坚果云等标准 WebDAV 服务。凭据仅加密保存在本机。
- **面向自动化**：提供 `jianjingoffice` 命令行工具与 MCP 服务，便于脚本和 AI 助手批量创建、转换与编辑真实办公文件。
- **开放可扩展**：基于 Apache-2.0 许可，代码、技能与国际化文案均可自由定制与二次开发。

> 本项目为后续持续延展开发的基础版本。我们会在保持格式兼容性、本地优先与开源许可的前提下，逐步打磨更简洁的交互与更贴合中文办公场景的能力。

## 功能特性

| 模块                | 能力                                                                    |
| ------------------- | ----------------------------------------------------------------------- |
| **文档 Docs**       | 富文本排版、表格、脚注、样式与修订，原生 `.docx` 读写                   |
| **表格 Sheets**     | 公式计算、单元格样式、图表与批量数据处理，原生 `.xlsx` 读写             |
| **演示 Slides**     | 幻灯片编排、母版与元素编辑，原生 `.pptx` 读写                           |
| **PDF**             | 阅读、批注、表单与格式转换                                              |
| **Markdown / HTML** | 所见即所得编辑、主题与导出                                              |
| **白板 Whiteboard** | 自由画布与图形协作                                                      |
| **AI 助手**         | 自带 API Key（BYOK），支持文档内容感知与可审阅的编辑                    |
| **云同步**          | 本机同步文件夹 / 光鸭短信直连 / 标准 WebDAV，自动建目录、比对更新与回拉 |
| **命令行 / MCP**    | `jianjingoffice` CLI 与 MCP 工具，面向自动化与智能体工作流              |

支持 macOS、Windows 与 Linux 桌面平台。

## 快速开始

### 安装发行版

从 [Releases](https://github.com/zhong228/JianjingOffice/releases) 下载对应平台的安装包（macOS `.dmg`、Windows `.exe`、Linux `.AppImage` / `.deb`）。

#### Windows 安装与安全提示

新发布的 Windows 安装包在尚未积累足够下载信誉时，Microsoft Defender SmartScreen 可能提示「已保护你的电脑 / 无法识别的应用」，浏览器也可能提示「很少有人下载」。这是 Windows 对新文件的信誉机制，并非病毒。请按以下任一方式继续安装：

1. 在蓝色提示窗口点击 **更多信息** → **仍要运行**；
2. 或右键下载的安装包 → **属性** → 勾选 **解除锁定** → **应用 / 确定**，再双击安装；
3. 或在 PowerShell 中执行：`Unblock-File -Path ".\JianjingOffice-Setup-1.0.0-x64.exe"`。

可在 Release 页面的 `SHA256SUMS.txt` 获取安装包校验值，用 `Get-FileHash -Algorithm SHA256 <安装包路径>` 核对完整性。待项目完成代码签名并积累信誉后，该提示将逐步消失。

### 从源码构建

需要 Node.js `>= 22.12.0` 与 npm `>= 10`：

```bash
git clone https://github.com/zhong228/JianjingOffice.git
cd JianjingOffice
npm ci               # 按 package-lock.json 精确安装依赖
npm run dev          # 启动开发模式
```

构建桌面应用与全部工作区：

```bash
npm run build:all
npm run shell        # 启动 Electron 桌面外壳
```

打包发行版：

```bash
npm run dist:mac
npm run dist:win
npm run dist:linux
```

也可以直接在 GitHub 仓库的 **Actions → Build Windows Installer** 中手动触发打包，无需本地配置构建环境；推送 `v*` 标签时会自动构建并把安装包附到对应测试版 Release。

### 命令行

```bash
jianjingoffice --help
jianjingoffice --version
```

首次打开桌面应用后，在 **设置 → AI 模型** 中填写你自己的 API Key 即可启用 AI 功能；默认使用 OpenAI 兼容接口，也可切换 Anthropic、Gemini、DeepSeek、Kimi、GLM、Qwen、OpenRouter 或自定义端点，不填写也能正常使用全部本地编辑能力。

## 目录结构

```text
apps/         桌面外壳（shell）与各编辑模块（docs / sheets / slides / pdf / markdown / html / whiteboard）
packages/     文档引擎、AI provider、国际化、UI 组件、CLI 等共享工作区
skills/       面向 AI 助手的技能定义
packaging/    Flatpak、Docker、Nix 等打包配置
tools/        构建、校验与质量检查脚本
e2e/          端到端测试
docs/         设计与开发文档
```

技术标识统一为 `jianjingoffice`：npm 工作区 `@jianjingoffice/*`、CLI 命令 `jianjingoffice`、应用 ID `com.jianjingoffice.app`。

## 参与开发

欢迎提交 Issue 与 Pull Request。开始之前请阅读：

- [贡献指南 CONTRIBUTING.md](CONTRIBUTING.md)
- [行为准则 CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- [安全说明 SECURITY.md](SECURITY.md)
- [隐私说明 PRIVACY.md](PRIVACY.md)

常用校验命令：

```bash
npm run lint
npm run typecheck
npm run test
npm run check:theme-colors
```

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

- Authors: [zhong228](https://github.com/zhong228)
- Committers and reviewers: [zhong228](https://github.com/zhong228)
- Approvers: [zhong228](https://github.com/zhong228)

Windows 发行版由 GitHub Actions 在 GitHub 托管 runner 上从本仓库源码构建，签名请求在 SignPath 面板人工审批；所有团队成员的 GitHub 与 SignPath 账号均启用多因素认证（MFA）。

本程序默认仅在本地处理文档，不会将任何信息传输到其他联网系统，除非用户在安装时或设置中主动启用云同步、AI 服务、字体下载、自动更新检查或匿名使用统计。Windows 安装程序会展示隐私政策，并提供匿名使用统计的启用/禁用选项（默认关闭）；用户可随时在「设置 → 常规」中更改。详见 [隐私说明 PRIVACY.md](PRIVACY.md)，其中也列出了 Google Analytics 4、光鸭云盘、AI 模型服务商等第三方服务的隐私政策。

## 许可证

本项目遵循 **[Apache License 2.0](LICENSE)** 开源许可发布。

关于代码来源与第三方组件归属，请查看 [NOTICE](NOTICE)。简境Office 是独立的产品名称与视觉标识，不使用任何上游项目的商标。
