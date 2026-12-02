use std::sync::{Mutex, MutexGuard, PoisonError};

use uuid::Uuid;

use super::claude::{patch_claude_live_config, validate_and_normalize_claude_settings};
use super::domain::{
    CreateProviderInput, Provider, ProviderSpec, TargetAgent, TargetAgentSnapshot,
};
use super::error::CoreError;
use super::live_engine::safe_write_live_config;
use super::paths::EnvironmentPaths;
use super::store::{self, ProviderStoreData};

pub struct SwitchService {
    paths: EnvironmentPaths,
    claude_lock: Mutex<()>,
    codex_lock: Mutex<()>,
    store_lock: Mutex<()>,
}

impl SwitchService {
    pub fn new(paths: EnvironmentPaths) -> Self {
        Self {
            paths,
            claude_lock: Mutex::new(()),
            codex_lock: Mutex::new(()),
            store_lock: Mutex::new(()),
        }
    }

    pub fn get_snapshot(
        &self,
        target_agent: TargetAgent,
    ) -> Result<TargetAgentSnapshot, CoreError> {
        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store = store::load_store(&self.paths.store_file())?;
        Ok(self.build_snapshot(&store, target_agent))
    }

    pub fn add_provider(
        &self,
        input: CreateProviderInput,
    ) -> Result<TargetAgentSnapshot, CoreError> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err(CoreError::Validation("名称不能为空".to_string()));
        }

        let normalized_spec = match &input.spec {
            ProviderSpec::ClaudeCode(settings) => {
                ProviderSpec::ClaudeCode(validate_and_normalize_claude_settings(settings)?)
            }
        };
        let target_agent = normalized_spec.target_agent();

        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store_path = self.paths.store_file();
        let mut store = store::load_store(&store_path)?;

        store.providers.push(Provider {
            id: Uuid::new_v4().to_string(),
            name: name.to_string(),
            spec: normalized_spec,
        });

        store::save_store(&store_path, &store)?;
        Ok(self.build_snapshot(&store, target_agent))
    }

    pub fn switch_provider(
        &self,
        target_agent: TargetAgent,
        provider_id: &str,
    ) -> Result<TargetAgentSnapshot, CoreError> {
        let _agent_guard = self.lock_agent(target_agent);

        let provider = {
            let _store_guard = lock_unpoisoned(&self.store_lock);
            let store = store::load_store(&self.paths.store_file())?;
            store
                .providers
                .into_iter()
                .find(|p| p.id == provider_id && p.target_agent() == target_agent)
                .ok_or_else(|| CoreError::ProviderNotFound(provider_id.to_string()))?
        };

        self.apply_provider_to_live_config(target_agent, &provider)?;

        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store_path = self.paths.store_file();
        let mut store = store::load_store(&store_path)?;
        let exists = store
            .providers
            .iter()
            .any(|p| p.id == provider_id && p.target_agent() == target_agent);
        if !exists {
            return Err(CoreError::ProviderNotFound(provider_id.to_string()));
        }

        store
            .active_providers
            .insert(target_agent, provider_id.to_string());
        store::save_store(&store_path, &store)?;

        Ok(self.build_snapshot(&store, target_agent))
    }

    fn apply_provider_to_live_config(
        &self,
        target_agent: TargetAgent,
        provider: &Provider,
    ) -> Result<(), CoreError> {
        match (target_agent, &provider.spec) {
            (TargetAgent::ClaudeCode, ProviderSpec::ClaudeCode(settings)) => {
                let live_path = self.paths.claude_live_config_path();
                let backup_dir = self.paths.first_write_backup_dir();
                safe_write_live_config(&live_path, &backup_dir, true, |current| {
                    patch_claude_live_config(&live_path, current, settings)
                })?;
                Ok(())
            }
            (TargetAgent::Codex, _) => Err(CoreError::UnsupportedTargetAgent(
                target_agent.as_label().to_string(),
            )),
        }
    }

    fn build_snapshot(
        &self,
        store: &ProviderStoreData,
        target_agent: TargetAgent,
    ) -> TargetAgentSnapshot {
        let providers = store
            .providers
            .iter()
            .filter(|p| p.target_agent() == target_agent)
            .cloned()
            .collect();
        let active_provider_id = store.active_providers.get(&target_agent).cloned();
        let live_config_path = self
            .paths
            .live_config_path(target_agent)
            .to_string_lossy()
            .into_owned();

        TargetAgentSnapshot {
            target_agent,
            live_config_path,
            active_provider_id,
            providers,
        }
    }

    fn lock_agent(&self, target_agent: TargetAgent) -> MutexGuard<'_, ()> {
        match target_agent {
            TargetAgent::ClaudeCode => lock_unpoisoned(&self.claude_lock),
            TargetAgent::Codex => lock_unpoisoned(&self.codex_lock),
        }
    }
}

fn lock_unpoisoned(mutex: &Mutex<()>) -> MutexGuard<'_, ()> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
