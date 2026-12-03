# Deep-Strip Upstream `farion1231/cc-switch` While Keeping Local Proxy

We replaced the clean-room `v0.1.0` rewrite with a deeply stripped fork of upstream `farion1231/cc-switch` (`85b93b1`), keeping only Claude Code and Codex, upstream's lossless field-level `live/` write engine, its `mode/` controller (Direct, Routing, and Aggregation Stack), and the full local reverse proxy (`proxy/`) backed by a 6-table SQLite database stored in `~/.cc-switch-pure/`. All other 16+ tools and ecosystem features (Skills, MCP, Prompts, Plugins, Sessions, Usage/Pricing/Balance, Official OAuth account management, System Tray, Auto-Launch, Auto-Updater, Deeplinks, Cloud Sync, Speedtest, Diagnostics, and commercial sponsor links/presets) were deleted from Rust, SQLite, and the frontend, while retaining upstream's `perUser` WiX installer template paired with `webviewInstallMode: skip` and a runtime WebView2 guard so offline Windows installs never hit Error 1722.

## Considered Options

- **Continue iterating on the clean-room rewrite (`archive/rewrite-v0.1.0`, formerly ADRs 0001 and 0002)**: We built and shipped `v0.1.0` this way, and dropped it because recreating upstream's battle-tested Windows `perUser` WiX packaging, mature provider form/editor UX, and lossless live-config/mode invariants took repeated fixes while still leaving users without cross-protocol local proxying, request/streaming rectifiers, failover, or multi-provider aggregation.
- **Deep-strip `farion1231/cc-switch` without `proxy/`**: Rejected because cross-protocol translation (Anthropic Messages ↔ OpenAI Chat / Responses ↔ Gemini), streaming/thinking/media rectifiers, circuit-breaker failover, and Codex/Claude aggregation stacks are the highest-value parts of upstream for third-party relays.

## Consequences

- Application data lives in `~/.cc-switch-pure/cc-switch.db` (6 tables only) so it stays completely isolated from an existing upstream `~/.cc-switch/` installation.
- Closing the main window detaches any active proxy takeover and exits cleanly (no background system tray process).
- Because the stripped codebase diverges heavily from upstream, future upstream bug fixes will be cherry-picked selectively rather than merged wholesale.
