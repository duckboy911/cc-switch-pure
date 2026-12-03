pub mod claude;
pub mod domain;
pub mod error;
pub mod fs_atomic;
pub mod json_patch;
pub mod live_engine;
pub mod paths;
pub mod service;
pub mod store;

pub use domain::{
    ClaudeAuthField, ClaudeModelConfig, ClaudeProviderSettings, CreateProviderInput, Provider,
    ProviderSpec, TargetAgent, TargetAgentSnapshot, UpdateProviderInput,
};
pub use error::CoreError;
pub use paths::EnvironmentPaths;
pub use service::SwitchService;
