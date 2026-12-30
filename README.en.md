<p align="center">
  <picture>
    <source srcset="docs/assets/readme/hero-dark.webp" media="(prefers-color-scheme: dark)">
    <img src="docs/assets/readme/hero.webp" alt="JianjiOffice — a minimal, local-first open-source AI office suite" width="100%">
  </picture>
</p>

<h1 align="center">JianjiOffice</h1>

<p align="center"><b>Simplicity first. Your documents, your machine.</b><br>
An open-source, local-first desktop office suite for Docs, Sheets, Slides, PDF, Markdown and HTML.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0"></a>
  <a href="https://github.com/zhong228/Jianjioffice/releases/latest"><img src="https://img.shields.io/github/v/release/zhong228/Jianjioffice" alt="Latest release"></a>
  <a href="README.md"><b>简体中文</b></a> ·
  <a href="#quick-start"><b>Quick start</b></a>
</p>

## About

**JianjiOffice (简极Office)** is an independently evolving open-source office
suite focused on a clean, restrained, local-first editing experience:

- **Local by default** — open, edit and save on your own device; no mandatory account or cloud service.
- **Real formats** — native `.docx`, `.xlsx` and `.pptx` read/write, plus PDF, Markdown, HTML and whiteboard.
- **Bring your own key** — connect your own model provider (Zhipu GLM free models by default, SiliconFlow, OpenAI, Anthropic, Gemini, DeepSeek and OpenAI-compatible local endpoints) in Settings.
- **Optional cloud sync** — a local sync folder works out of the box; for cross-device use, sign in to Guangya Cloud with an SMS code (no desktop client needed, 2 TB free) or connect any standard WebDAV service. Credentials stay encrypted on your device.
- **Scriptable** — `jianjioffice` CLI and MCP server for automation and agent workflows.
- **Apache-2.0** — free to use, customize and extend.

## Quick start

Download installers for macOS, Windows and Linux from
[Releases](https://github.com/zhong228/Jianjioffice/releases), or build from source:

```bash
git clone https://github.com/zhong228/Jianjioffice.git
cd Jianjioffice
npm ci
npm run dev
```

Build all workspaces and the desktop shell:

```bash
npm run build:all
npm run shell
```

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and
[PRIVACY.md](PRIVACY.md). Package names use the `@jianjioffice/*` scope, the
CLI is `jianjioffice`, and the desktop app ID is `com.jianjioffice.app`.

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution and
third-party component notices. JianjiOffice is an independent product name and
identity and does not use any upstream trademarks.
