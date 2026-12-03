use std::sync::{Mutex, MutexGuard, PoisonError};

use uuid::Uuid;

use super::claude::{patch_claude_live_config, validate_and_normalize_claude_settings};
use super::domain::{
    CreateProviderInput, Provider, ProviderSpec, TargetAgent, TargetAgentSnapshot,
    UpdateProviderInput,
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
        let name = validate_provider_name(&input.name)?;
        let normalized_spec = validate_and_normalize_spec(&input.spec)?;
        let target_agent = normalized_spec.target_agent();

        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store_path = self.paths.store_file();
        let mut store = store::load_store(&store_path)?;

        store.providers.push(Provider {
            id: Uuid::new_v4().to_string(),
            name,
            spec: normalized_spec,
        });

        store::save_store(&store_path, &store)?;
        Ok(self.build_snapshot(&store, target_agent))
    }

    pub fn update_provider(
        &self,
        input: UpdateProviderInput,
    ) -> Result<TargetAgentSnapshot, CoreError> {
        let name = validate_provider_name(&input.name)?;
        let normalized_spec = validate_and_normalize_spec(&input.spec)?;
        let target_agent = normalized_spec.target_agent();

        let _agent_guard = self.lock_agent(target_agent);

        let (previous_provider, updated_provider, is_active) = {
            let _store_guard = lock_unpoisoned(&self.store_lock);
            let store = store::load_store(&self.paths.store_file())?;
            let existing = store
                .providers
                .iter()
                .find(|p| p.id == input.id)
                .ok_or_else(|| CoreError::ProviderNotFound(input.id.clone()))?;
            if existing.target_agent() != target_agent {
                let msg = "不能更改 Provider 所属的目标代理".to_string();
                return Err(CoreError::Validation(msg));
            }

            let is_active = store
                .active_providers
                .get(&target_agent)
                .is_some_and(|active_id| active_id == input.id.as_str());
            let updated = Provider {
                id: existing.id.clone(),
                name,
                spec: normalized_spec,
            };
            (existing.clone(), updated, is_active)
        };

        if is_active {
            self.apply_provider_to_live_config(target_agent, &updated_provider)?;
        }

        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store_path = self.paths.store_file();
        let mut store = store::load_store(&store_path)?;
        let slot = store
            .providers
            .iter_mut()
            .find(|p| p.id == input.id && p.target_agent() == target_agent)
            .ok_or_else(|| CoreError::ProviderNotFound(input.id.clone()))?;
        *slot = updated_provider;

        if let Err(err) = store::save_store(&store_path, &store) {
            if is_active {
                let _ = self.apply_provider_to_live_config(target_agent, &previous_provider);
            }
            return Err(err);
        }

        Ok(self.build_snapshot(&store, target_agent))
    }

    pub fn duplicate_provider(
        &self,
        target_agent: TargetAgent,
        provider_id: &str,
    ) -> Result<TargetAgentSnapshot, CoreError> {
        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store_path = self.paths.store_file();
        let mut store = store::load_store(&store_path)?;

        let Some(source_idx) = store
            .providers
            .iter()
            .position(|p| p.id == provider_id && p.target_agent() == target_agent)
        else {
            return Err(CoreError::ProviderNotFound(provider_id.to_string()));
        };

        let source = &store.providers[source_idx];
        let copy = Provider {
            id: Uuid::new_v4().to_string(),
            name: next_duplicate_name(&store.providers, target_agent, &source.name),
            spec: source.spec.clone(),
        };

        store.providers.insert(source_idx + 1, copy);
        store::save_store(&store_path, &store)?;
        Ok(self.build_snapshot(&store, target_agent))
    }

    pub fn delete_provider(
        &self,
        target_agent: TargetAgent,
        provider_id: &str,
    ) -> Result<TargetAgentSnapshot, CoreError> {
        let _agent_guard = self.lock_agent(target_agent);
        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store_path = self.paths.store_file();
        let mut store = store::load_store(&store_path)?;

        let Some(pos) = store
            .providers
            .iter()
            .position(|p| p.id == provider_id && p.target_agent() == target_agent)
        else {
            return Err(CoreError::ProviderNotFound(provider_id.to_string()));
        };

        let is_active = store
            .active_providers
            .get(&target_agent)
            .is_some_and(|active_id| active_id == provider_id);
        if is_active {
            return Err(CoreError::CannotDeleteActiveProvider);
        }

        store.providers.remove(pos);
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

fn validate_provider_name(raw: &str) -> Result<String, CoreError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation("名称不能为空".to_string()));
    }
    Ok(trimmed.to_string())
}

fn validate_and_normalize_spec(spec: &ProviderSpec) -> Result<ProviderSpec, CoreError> {
    match spec {
        ProviderSpec::ClaudeCode(settings) => {
            let normalized = validate_and_normalize_claude_settings(settings)?;
            Ok(ProviderSpec::ClaudeCode(normalized))
        }
    }
}

fn next_duplicate_name(
    providers: &[Provider],
    target_agent: TargetAgent,
    base_name: &str,
) -> String {
    let first_candidate = format!("{base_name} (副本)");
    if !has_provider_name(providers, target_agent, &first_candidate) {
        return first_candidate;
    }

    let mut suffix = 2usize;
    loop {
        let candidate = format!("{base_name} (副本 {suffix})");
        if !has_provider_name(providers, target_agent, &candidate) {
            return candidate;
        }
        suffix += 1;
    }
}

fn has_provider_name(providers: &[Provider], target_agent: TargetAgent, name: &str) -> bool {
    providers
        .iter()
        .any(|p| p.target_agent() == target_agent && p.name == name)
}

fn lock_unpoisoned(mutex: &Mutex<()>) -> MutexGuard<'_, ()> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
