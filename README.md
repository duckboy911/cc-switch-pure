<div align="center">

<img src="public/logo.svg" alt="CC Switch Pure" width="96" height="96" />

# CC Switch Pure

**简体中文** | [English](./README.en.md)

**基于 [`farion1231/cc-switch`](https://github.com/farion1231/cc-switch) 深度裁剪的纯净桌面版——专注 Claude Code、Codex、Pi、DeepSeek Harness、ZCode 供应商管理、本地 Proxy 路由与用量中心。**

</div>

## 保留的核心能力

- **五款核心目标工具**：
  - **Claude Code** 与 **Codex**（含 Codex Desktop 26.1117+ 状态同步）：字段级无损直连切换 + 完整本地 Proxy 路由/聚合。
  - **Pi**、**DeepSeek Harness**（含官方账号 OAuth 登录与余额查询）、**ZCode**：叠加式（Additive）多供应商管理，直接同步到各工具原生配置而不破坏用户已有条目。
- **字段级无损直连切换**：沿用上游 v4 `live/` 写入引擎，仅替换连接、凭据与模型字段，保留用户自己的 hooks、MCP、Skills、插件、权限与 TOML 注释。
- **完整本地 Proxy 引擎**：保留直连 / 路由 / 聚合（Stack）三种模式、跨协议格式转换、自动故障转移与熔断器、流式与思考/媒体整流器、隐私脱敏过滤。
- **用量中心（Usage Center）**：同时支持本地 Proxy 实时请求记账与五款客户端本地会话日志增量扫描（无需开启代理也有统计），提供热力图、趋势图、供应商/模型维度排行、请求明细抽屉、模型定价表（支持 `models.dev` 自动同步）及多币种汇率换算。
- **独立数据目录**：数据存储在 `~/.cc-switch-pure/`，与原版 `~/.cc-switch/` 完全隔离互不冲突。
- **Linux & Windows 跨平台打包**：通过 GitHub Actions 自动编译 Linux `x86_64`（`.deb` / `.AppImage`）与 Windows `x86_64`（`perUser` 免管理员 `.msi` + `-Portable.zip`，安装阶段不联网下载 WebView2）。

## 深度移除的模块（代码、表结构与依赖全删）

- 其余 13+ 款非核心工具适配
- Skills / MCP（含 `rmcp`）/ Prompts / Plugins / OMO 管理
- 会话内容阅读器（`session_manager` / `SessionsPage`）与历史迁移
- JS 余额爬虫脚本引擎（`rquickjs` / `UsageScript`）
- 系统托盘常驻、开机自启、应用内自动更新、WebDAV/S3 云同步、Deeplink、端点测速、IP 诊断、自定义图标库、工具生命周期安装器、全部商业赞助商与推广预设

## 安装与下载

前往 [GitHub Releases](https://github.com/duckboy911/cc-switch-pure/releases) 下载对应平台的安装包或便携版。

## License

MIT — 基于 [`farion1231/cc-switch`](https://github.com/farion1231/cc-switch)（MIT）深度裁剪。
