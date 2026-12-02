# Tauri 2 Shell, Single-File JSON Store, and Codex Custom Route Normalization

We use Tauri 2 with a minimal React/TypeScript UI and a lightweight Rust core, persisting Providers in a single local JSON file (`~/.cc-switch-pure/providers.json`) instead of SQLite. For third-party Codex Providers, all relays are projected into a single fixed `[model_providers.custom]` table with `experimental_bearer_token` (leaving `auth.json` untouched), while official OpenAI API key Providers fall back to Codex's built-in `openai` provider and write `OPENAI_API_KEY` into `auth.json`.

## Considered Options

- **Pure Rust native GUI (`Slint` / `egui` / `iced`)**: Rejected because Linux CJK input methods (fcitx5/ibus) and polished form UX require significantly more effort than system WebViews, whereas a minimal Tauri 2 app stays small (~5–10 MB) while keeping Rust's lossless `toml_edit` and mature GitHub Actions packaging.
- **SQLite (`rusqlite`) like `cc-switch`**: Rejected because we have no request logs, usage rollups, or relational extension tables; a typical user stores 5–30 Providers, so a single `0600` JSON file eliminates schema migration debt.
- **Per-relay Codex `[model_providers.<slug>]` tables or writing third-party keys to `auth.json`**: Rejected because Codex 0.148+ rejects reserved table names (`openai`, `ollama`, `lmstudio`) and partitions session history by `model_provider` ID (breaking `/resume` across switches), and Codex 0.149+ no longer reads custom provider keys from `auth.json`.

## Consequences

- Linux CI targets `ubuntu-22.04` (`webkit2gtk-4.1`, glibc 2.35+) for `.deb` and `.AppImage`; Windows CI targets `windows-latest` for `.msi` and `-Portable.zip`, with both portable and installed builds sharing `~/.cc-switch-pure/`.
- Switching between third-party Codex relays preserves a single session history bucket (`custom`) and never clobbers an existing official login in `auth.json`.
