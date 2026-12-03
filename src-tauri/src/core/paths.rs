use std::path::PathBuf;

use super::domain::TargetAgent;
use super::error::CoreError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnvironmentPaths {
    pub app_data_dir: PathBuf,
    pub claude_config_dir: PathBuf,
    pub codex_config_dir: PathBuf,
}

impl EnvironmentPaths {
    pub fn new(
        app_data_dir: PathBuf,
        claude_config_dir: PathBuf,
        codex_config_dir: PathBuf,
    ) -> Self {
        Self {
            app_data_dir,
            claude_config_dir,
            codex_config_dir,
        }
    }

    pub fn from_system() -> Result<Self, CoreError> {
        let home_dir = dirs::home_dir().ok_or(CoreError::HomeDirUnavailable)?;
        Ok(Self::resolve_from_env(home_dir, |key| {
            std::env::var(key).ok()
        }))
    }

    pub fn resolve_from_env<F>(home_dir: PathBuf, get_env: F) -> Self
    where
        F: Fn(&str) -> Option<String>,
    {
        let app_data_dir = home_dir.join(".cc-switch-pure");
        let claude_config_dir =
            resolve_dir_override(&get_env, "CLAUDE_CONFIG_DIR", home_dir.join(".claude"));
        let codex_config_dir =
            resolve_dir_override(&get_env, "CODEX_HOME", home_dir.join(".codex"));

        Self {
            app_data_dir,
            claude_config_dir,
            codex_config_dir,
        }
    }

    pub fn store_file(&self) -> PathBuf {
        self.app_data_dir.join("providers.json")
    }

    pub fn first_write_backup_dir(&self) -> PathBuf {
        self.app_data_dir.join("backups").join("first-write")
    }

    pub fn claude_live_config_path(&self) -> PathBuf {
        self.claude_config_dir.join("settings.json")
    }

    pub fn codex_live_config_path(&self) -> PathBuf {
        self.codex_config_dir.join("config.toml")
    }

    pub fn codex_auth_config_path(&self) -> PathBuf {
        self.codex_config_dir.join("auth.json")
    }

    pub fn live_config_path(&self, target_agent: TargetAgent) -> PathBuf {
        match target_agent {
            TargetAgent::ClaudeCode => self.claude_live_config_path(),
            TargetAgent::Codex => self.codex_live_config_path(),
        }
    }
}

fn resolve_dir_override<F>(get_env: &F, var_name: &str, default_dir: PathBuf) -> PathBuf
where
    F: Fn(&str) -> Option<String>,
{
    match get_env(var_name) {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                default_dir
            } else {
                PathBuf::from(trimmed)
            }
        }
        None => default_dir,
    }
}
