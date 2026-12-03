pub mod claude;
pub mod codex;
pub mod domain;
pub mod error;
pub mod export_import;
pub mod fs_atomic;
pub mod json_patch;
pub mod live_engine;
pub mod paths;
pub mod service;
pub mod store;
pub mod validation;

pub use domain::{
    ClaudeAuthField, ClaudeModelConfig, ClaudeProviderSettings, CodexProviderSettings, ConfigDrift,
    ConfigDriftKind, CreateProviderInput, Provider, ProviderSpec, TargetAgent, TargetAgentSnapshot,
    UpdateProviderInput, DEFAULT_CODEX_WIRE_API,
};
pub use error::CoreError;
pub use export_import::{
    ExportProvidersResult, ImportProvidersResult, ProviderExportPayload, EXPORT_SCHEMA_VERSION,
};
pub use paths::EnvironmentPaths;
pub use service::SwitchService;
