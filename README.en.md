<div align="center">

<img src="public/logo.svg" alt="CC Switch Pure" width="96" height="96" />

# CC Switch Pure

[简体中文](./README.md) | **English**

**A stripped-down, pure desktop edition of [`farion1231/cc-switch`](https://github.com/farion1231/cc-switch) — focused on provider management, local proxy routing, and usage analytics for Claude Code, Codex, Pi, DeepSeek Harness, and ZCode.**

</div>

## Core Features

- **Five Supported AI Coding Tools**:
  - **Claude Code** & **Codex** (including Codex Desktop 26.1117+ model state sync): field-level lossless direct switching plus full local proxy routing and aggregation.
  - **Pi**, **DeepSeek Harness** (including official account OAuth sign-in & balance lookup), and **ZCode**: additive multi-provider management that syncs directly into each tool's native config without overwriting existing user entries.
- **Field-Level Lossless Direct Switching**: Built on upstream v4's `live/` writer, replacing only endpoint, credential, and model fields while preserving your own hooks, MCP configs, skills, plugins, permissions, and TOML comments.
- **Full Local Proxy Engine**: Supports Direct / Routing / Aggregation (Stack) modes, cross-protocol translation, automatic failover with circuit breaking, streaming/thinking/media rectifiers, and privacy filtering.
- **Usage Center**: Combines live local-proxy request accounting with incremental scanning of local session logs across all five tools (works even without enabling the proxy), featuring a heatmap, trend charts, provider/model leaderboards, request detail drawer, editable model pricing (with `models.dev` auto-sync), and multi-currency exchange rates.
- **Isolated Data Directory**: Stores all data in `~/.cc-switch-pure/`, keeping it completely separate from upstream `~/.cc-switch/`.
- **Linux & Windows Packaging**: Automated GitHub Actions builds for Linux `x86_64` (`.deb` / `.AppImage`) and Windows `x86_64` (`perUser` non-admin `.msi` + `-Portable.zip`, with offline-safe installation that never downloads WebView2 during setup).

## Deeply Stripped Modules (Code, Schema & Dependencies Removed)

- All 13+ other non-core tool integrations
- Skills / MCP (including `rmcp`) / Prompts / Plugins / OMO management
- Session content reader (`session_manager` / `SessionsPage`) and history migration
- JS balance scraper engine (`rquickjs` / `UsageScript`)
- System tray residency, auto-launch, in-app auto-updater, WebDAV/S3 cloud sync, deeplinks, endpoint speedtest, IP diagnostics, custom icon library, tool lifecycle installers, and all commercial sponsor/affiliate presets

## Download & Install

Download the installer or portable archive for your platform from [GitHub Releases](https://github.com/duckboy911/cc-switch-pure/releases).

## License

MIT — deeply stripped from [`farion1231/cc-switch`](https://github.com/farion1231/cc-switch) (MIT).
