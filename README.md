<div align="center">

<img src="public/logo.svg" alt="CC Switch Pure" width="96" height="96" />

# CC Switch Pure

**基于 [`farion1231/cc-switch`](https://github.com/farion1231/cc-switch) 深度裁剪的纯净桌面版——只保留 Claude Code + Codex 供应商切换与本地 Proxy 路由。**

</div>

## 保留的核心能力

- **仅支持两个目标工具**：**Claude Code** 与 **Codex**（彻底移除其余 16+ 款工具适配）。
- **字段级无损直连切换**：沿用上游 v4 `live/` 写入引擎，仅替换连接、凭据与模型字段，保留用户自己的 hooks、MCP、Skills、插件、权限与 TOML 注释。
- **完整本地 Proxy 引擎**：保留直连 / 路由 / 聚合（Stack）三种模式、跨协议格式转换、自动故障转移与熔断器、流式与思考/媒体整流器、隐私脱敏过滤。
- **独立数据目录**：数据存储在 `~/.cc-switch-pure/`，与原版 `~/.cc-switch/` 完全隔离互不冲突。
- **Linux & Windows 跨平台打包**：通过 GitHub Actions 自动编译 Linux `x86_64`（`.deb` / `.AppImage`）与 Windows `x86_64`（`perUser` 免管理员 `.msi` + `-Portable.zip`，安装阶段不联网下载 WebView2）。

## 深度移除的模块（代码、表结构与依赖全删）

- Skills / MCP（含 `rmcp`）/ Prompts / Plugins / OMO 管理
- 会话日志阅读器（`session_manager`）与历史迁移
- 用量统计 / 价格表 / 汇率 / 余额爬虫脚本（含 `rquickjs`、`rust_decimal`）
- 官方 OAuth 多账号池（仅管理 API Key 与第三方中转站）
- 系统托盘常驻、开机自启、应用内自动更新、WebDAV/S3 云同步、Deeplink、端点测速、IP 诊断、自定义图标库、工具生命周期安装器、全部商业赞助商与推广预设

## 安装与下载

前往 [GitHub Releases](https://github.com/duckboy911/cc-switch-pure/releases) 下载对应平台的安装包或便携版。

## License

MIT — 基于 [`farion1231/cc-switch`](https://github.com/farion1231/cc-switch)（MIT）深度裁剪。
