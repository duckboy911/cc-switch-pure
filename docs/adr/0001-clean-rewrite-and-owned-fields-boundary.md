# Clean Rewrite and Owned-Fields Direct-Switch Boundary

We are building CC Switch Pure from scratch as a standalone, offline desktop switcher for Claude Code and Codex instead of forking `farion1231/cc-switch`. The application owns only each Target Agent's connection, authentication, and model fields (direct config writes only), explicitly excluding Skills, MCP, Prompts, Plugins, Sessions, Usage/Billing, local reverse proxying, official OAuth account pooling, and outbound network requests.

## Considered Options

- **Fork and strip `farion1231/cc-switch`**: Rejected because `cc-switch` (~26 MB across Rust and TypeScript) couples provider switching tightly to a 222 KB SQLite schema, a 45-file local proxy, 18 tool adapters, and dozens of heavy crates (`rquickjs`, `rmcp`, `axum`, `rusqlite`). Stripping it would break upstream mergeability while retaining legacy architectural debt.
- **Include a local reverse proxy for cross-protocol translation**: Rejected because mainstream relays and model vendors now expose native Anthropic and OpenAI-compatible endpoints, and a resident proxy adds background process management and streaming edge-case bugs.

## Consequences

- We reuse `cc-switch`'s hard-won config-writing lessons (lossless field-level patching, optimistic hash checks, atomic replacement, first-write backup, and Codex `[model_providers.custom]` normalization) without inheriting its codebase.
- The application stays strictly offline with zero outbound network calls, ensuring API keys never leave the user's machine.
