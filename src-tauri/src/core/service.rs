use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};

use uuid::Uuid;

use super::claude::{
    detect_claude_config_drift, patch_claude_live_config, scan_claude_live_config,
    validate_and_normalize_claude_settings,
};
use super::codex::{
    detect_codex_config_drift, patch_codex_auth_config, patch_codex_live_config,
    scan_codex_live_config, validate_and_normalize_codex_settings,
};
use super::domain::{
    next_unique_name, CodexProviderSettings, ConfigDrift, CreateProviderInput, Provider,
    ProviderSpec, TargetAgent, TargetAgentSnapshot, UpdateProviderInput,
    DEFAULT_IMPORTED_PROVIDER_NAME,
};
use super::error::CoreError;
use super::export_import::{self, ExportProvidersResult, ImportProvidersResult};
use super::live_engine::{
    read_live_config, rollback_live_write, rollback_live_writes, safe_write_live_config,
    WriteOutcome, WrittenLiveConfig,
};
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
        let _agents_guard = self.lock_all_agents();
        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store_path = self.paths.store_file();
        let mut store = store::load_store(&store_path)?;

        if self.ensure_first_run_import_all_agents(&mut store) {
            store::save_store(&store_path, &store)?;
        }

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
        self.update_provider_with_save_hook(input, || Ok(()))
    }

    fn update_provider_with_save_hook<H>(
        &self,
        input: UpdateProviderInput,
        before_save: H,
    ) -> Result<TargetAgentSnapshot, CoreError>
    where
        H: FnOnce() -> Result<(), CoreError>,
    {
        let name = validate_provider_name(&input.name)?;
        let normalized_spec = validate_and_normalize_spec(&input.spec)?;
        let target_agent = normalized_spec.target_agent();

        let _agent_guard = self.lock_agent(target_agent);

        let (updated_provider, is_active) = {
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
            (updated, is_active)
        };

        let written_configs = if is_active {
            self.write_provider_to_live_config(target_agent, &updated_provider)?
        } else {
            Vec::new()
        };

        let commit_result: Result<TargetAgentSnapshot, CoreError> = (|| {
            let _store_guard = lock_unpoisoned(&self.store_lock);
            let store_path = self.paths.store_file();
            let mut store = store::load_store(&store_path)?;
            let slot = store
                .providers
                .iter_mut()
                .find(|p| p.id == input.id && p.target_agent() == target_agent)
                .ok_or_else(|| CoreError::ProviderNotFound(input.id.clone()))?;
            *slot = updated_provider;
            before_save()?;
            store::save_store(&store_path, &store)?;
            Ok(self.build_snapshot(&store, target_agent))
        })();

        if commit_result.is_err() {
            rollback_live_writes(&written_configs);
        }

        commit_result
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
        let base = &source.name;
        let copy = Provider {
            id: Uuid::new_v4().to_string(),
            name: next_unique_name(&store.providers, target_agent, base, "副本", false),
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

        let written_configs = self.write_provider_to_live_config(target_agent, &provider)?;

        let commit_result: Result<TargetAgentSnapshot, CoreError> = (|| {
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
        })();

        if commit_result.is_err() {
            rollback_live_writes(&written_configs);
        }

        commit_result
    }

    pub fn reapply_active_provider(
        &self,
        target_agent: TargetAgent,
    ) -> Result<TargetAgentSnapshot, CoreError> {
        let _agent_guard = self.lock_agent(target_agent);

        let active_provider = {
            let _store_guard = lock_unpoisoned(&self.store_lock);
            let store = store::load_store(&self.paths.store_file())?;
            let Some(active_id) = store.active_providers.get(&target_agent) else {
                let label = target_agent.as_label().to_string();
                return Err(CoreError::NoActiveProvider(label));
            };
            store
                .providers
                .into_iter()
                .find(|p| p.id == active_id.as_str() && p.target_agent() == target_agent)
                .ok_or_else(|| CoreError::ProviderNotFound(active_id.clone()))?
        };

        self.write_provider_to_live_config(target_agent, &active_provider)?;

        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store = store::load_store(&self.paths.store_file())?;
        Ok(self.build_snapshot(&store, target_agent))
    }

    pub fn export_providers_json(&self) -> Result<String, CoreError> {
        let _agents_guard = self.lock_all_agents();
        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store_path = self.paths.store_file();
        let mut store = store::load_store(&store_path)?;
        if self.ensure_first_run_import_all_agents(&mut store) {
            store::save_store(&store_path, &store)?;
        }
        export_import::serialize_providers_export(&store.providers)
    }

    pub fn export_providers_to_path(
        &self,
        target_path: &Path,
    ) -> Result<ExportProvidersResult, CoreError> {
        export_import::validate_file_path(target_path, "导出文件路径不能为空")?;
        let _agents_guard = self.lock_all_agents();
        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store_path = self.paths.store_file();
        let mut store = store::load_store(&store_path)?;
        if self.ensure_first_run_import_all_agents(&mut store) {
            store::save_store(&store_path, &store)?;
        }
        export_import::write_providers_export(target_path, &store.providers)
    }

    pub fn import_providers_json(
        &self,
        raw_json: &str,
    ) -> Result<ImportProvidersResult, CoreError> {
        let parsed = export_import::parse_and_validate_export_json(raw_json)?;
        let _store_guard = lock_unpoisoned(&self.store_lock);
        let store_path = self.paths.store_file();
        let mut store = store::load_store(&store_path)?;
        let result = export_import::merge_imported_providers(&mut store, parsed);
        if result.imported_count > 0 {
            store::save_store(&store_path, &store)?;
        }
        Ok(result)
    }

    pub fn import_providers_from_path(
        &self,
        source_path: &Path,
    ) -> Result<ImportProvidersResult, CoreError> {
        let raw_json = export_import::read_export_file(source_path)?;
        self.import_providers_json(&raw_json)
    }

    fn ensure_first_run_import_all_agents(&self, store: &mut ProviderStoreData) -> bool {
        let mut imported_any = false;
        for agent in TargetAgent::ALL {
            let has_providers = store.providers.iter().any(|p| p.target_agent() == agent);
            if has_providers {
                continue;
            }
            if let Some(provider) = self.scan_live_config_for_import(agent) {
                let imported_id = provider.id.clone();
                store.providers.push(provider);
                store.active_providers.insert(agent, imported_id);
                imported_any = true;
            }
        }
        imported_any
    }

    fn scan_live_config_for_import(&self, target_agent: TargetAgent) -> Option<Provider> {
        match target_agent {
            TargetAgent::ClaudeCode => {
                let live_path = self.paths.claude_live_config_path();
                let bytes = read_live_config(&live_path).ok().flatten();
                let settings = scan_claude_live_config(&live_path, bytes.as_deref())?;
                Some(Provider {
                    id: Uuid::new_v4().to_string(),
                    name: DEFAULT_IMPORTED_PROVIDER_NAME.to_string(),
                    spec: ProviderSpec::ClaudeCode(settings),
                })
            }
            TargetAgent::Codex => {
                let config_path = self.paths.codex_live_config_path();
                let auth_path = self.paths.codex_auth_config_path();
                let config_bytes = read_live_config(&config_path).ok()?;
                let auth_bytes = read_live_config(&auth_path).ok().flatten();
                let scanned = scan_codex_live_config(
                    &config_path,
                    config_bytes.as_deref(),
                    &auth_path,
                    auth_bytes.as_deref(),
                )?;
                Some(Provider {
                    id: Uuid::new_v4().to_string(),
                    name: scanned
                        .name
                        .unwrap_or_else(|| DEFAULT_IMPORTED_PROVIDER_NAME.to_string()),
                    spec: ProviderSpec::Codex(scanned.settings),
                })
            }
        }
    }

    fn detect_active_config_drift(
        &self,
        store: &ProviderStoreData,
        target_agent: TargetAgent,
    ) -> Option<ConfigDrift> {
        let active_id = store.active_providers.get(&target_agent)?;
        let active = store
            .providers
            .iter()
            .find(|p| p.id == active_id.as_str() && p.target_agent() == target_agent)?;

        match (target_agent, &active.spec) {
            (TargetAgent::ClaudeCode, ProviderSpec::ClaudeCode(settings)) => {
                let live_path = self.paths.claude_live_config_path();
                let current = read_live_config(&live_path);
                detect_claude_config_drift(&live_path, current, settings)
            }
            (TargetAgent::Codex, ProviderSpec::Codex(settings)) => {
                let config_path = self.paths.codex_live_config_path();
                let auth_path = self.paths.codex_auth_config_path();
                let config_result = read_live_config(&config_path);
                let auth_result = read_live_config(&auth_path);
                detect_codex_config_drift(
                    &config_path,
                    config_result,
                    &auth_path,
                    auth_result,
                    settings,
                )
            }
            _ => None,
        }
    }

    fn write_provider_to_live_config(
        &self,
        target_agent: TargetAgent,
        provider: &Provider,
    ) -> Result<Vec<WrittenLiveConfig>, CoreError> {
        match (target_agent, &provider.spec) {
            (TargetAgent::ClaudeCode, ProviderSpec::ClaudeCode(settings)) => {
                let live_path = self.paths.claude_live_config_path();
                let backup_dir = self.paths.first_write_backup_dir();
                let outcome = safe_write_live_config(&live_path, &backup_dir, |current| {
                    patch_claude_live_config(&live_path, current, settings)
                })?;
                Ok(match outcome {
                    WriteOutcome::Written(record) => vec![record],
                    WriteOutcome::Unchanged => Vec::new(),
                })
            }
            (TargetAgent::Codex, ProviderSpec::Codex(settings)) => {
                self.write_codex_live_config(&provider.name, settings)
            }
            _ => {
                let msg = "Provider 配置与目标代理不匹配".to_string();
                Err(CoreError::Validation(msg))
            }
        }
    }

    fn write_codex_live_config(
        &self,
        provider_name: &str,
        settings: &CodexProviderSettings,
    ) -> Result<Vec<WrittenLiveConfig>, CoreError> {
        match settings {
            CodexProviderSettings::ThirdPartyRelay { .. } => {
                let config_path = self.paths.codex_live_config_path();
                let auth_path = self.paths.codex_auth_config_path();
                let backup_dir = self.paths.first_write_backup_dir();
                let auth_bytes = read_live_config(&auth_path).ok().flatten();
                let outcome = safe_write_live_config(&config_path, &backup_dir, |current| {
                    patch_codex_live_config(
                        &config_path,
                        current,
                        provider_name,
                        settings,
                        auth_bytes.as_deref(),
                    )
                })?;
                Ok(match outcome {
                    WriteOutcome::Written(record) => vec![record],
                    WriteOutcome::Unchanged => Vec::new(),
                })
            }
            CodexProviderSettings::OfficialApiKey { api_key, .. } => {
                self.write_codex_official_api_key(provider_name, settings, api_key)
            }
        }
    }

    fn write_codex_official_api_key(
        &self,
        provider_name: &str,
        settings: &CodexProviderSettings,
        api_key: &str,
    ) -> Result<Vec<WrittenLiveConfig>, CoreError> {
        self.write_codex_official_api_key_with_hook(provider_name, settings, api_key, || {})
    }

    fn write_codex_official_api_key_with_hook<H>(
        &self,
        provider_name: &str,
        settings: &CodexProviderSettings,
        api_key: &str,
        after_toml_write: H,
    ) -> Result<Vec<WrittenLiveConfig>, CoreError>
    where
        H: FnOnce(),
    {
        let config_path = self.paths.codex_live_config_path();
        let auth_path = self.paths.codex_auth_config_path();
        let backup_dir = self.paths.first_write_backup_dir();

        // Preflight both files in memory before writing either so malformed TOML or
        // malformed auth.json aborts cleanly without modifying the other file.
        let preflight_toml = read_live_config(&config_path)?;
        let _ = patch_codex_live_config(
            &config_path,
            preflight_toml.as_deref(),
            provider_name,
            settings,
            None,
        )?;

        let preflight_auth = read_live_config(&auth_path)?;
        let _ = patch_codex_auth_config(&auth_path, preflight_auth.as_deref(), api_key)?;

        let toml_outcome = safe_write_live_config(&config_path, &backup_dir, |current| {
            patch_codex_live_config(&config_path, current, provider_name, settings, None)
        })?;

        after_toml_write();

        let auth_result = safe_write_live_config(&auth_path, &backup_dir, |current| {
            patch_codex_auth_config(&auth_path, current, api_key)
        });
        let auth_outcome = match auth_result {
            Ok(outcome) => outcome,
            Err(err) => {
                if let WriteOutcome::Written(toml_written) = toml_outcome {
                    rollback_live_write(&toml_written);
                }
                return Err(err);
            }
        };

        let mut written = Vec::new();
        if let WriteOutcome::Written(record) = toml_outcome {
            written.push(record);
        }
        if let WriteOutcome::Written(record) = auth_outcome {
            written.push(record);
        }
        Ok(written)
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
        let config_drift = self.detect_active_config_drift(store, target_agent);

        TargetAgentSnapshot {
            target_agent,
            live_config_path,
            active_provider_id,
            providers,
            config_drift,
        }
    }

    fn lock_agent(&self, target_agent: TargetAgent) -> MutexGuard<'_, ()> {
        match target_agent {
            TargetAgent::ClaudeCode => lock_unpoisoned(&self.claude_lock),
            TargetAgent::Codex => lock_unpoisoned(&self.codex_lock),
        }
    }

    fn lock_all_agents(&self) -> (MutexGuard<'_, ()>, MutexGuard<'_, ()>) {
        // Always lock Claude before Codex to maintain a strict global lock order.
        let claude = lock_unpoisoned(&self.claude_lock);
        let codex = lock_unpoisoned(&self.codex_lock);
        (claude, codex)
    }
}

pub(crate) fn validate_provider_name(raw: &str) -> Result<String, CoreError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation("名称不能为空".to_string()));
    }
    Ok(trimmed.to_string())
}

pub(crate) fn validate_and_normalize_spec(spec: &ProviderSpec) -> Result<ProviderSpec, CoreError> {
    match spec {
        ProviderSpec::ClaudeCode(settings) => {
            let normalized = validate_and_normalize_claude_settings(settings)?;
            Ok(ProviderSpec::ClaudeCode(normalized))
        }
        ProviderSpec::Codex(settings) => {
            let normalized = validate_and_normalize_codex_settings(settings)?;
            Ok(ProviderSpec::Codex(normalized))
        }
    }
}

fn lock_unpoisoned(mutex: &Mutex<()>) -> MutexGuard<'_, ()> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::TempDir;

    use super::*;

    fn test_paths(tmp: &TempDir) -> EnvironmentPaths {
        EnvironmentPaths::new(
            tmp.path().join("app-data"),
            tmp.path().join("claude-config"),
            tmp.path().join("codex-config"),
        )
    }

    fn count_source_markers(dir: &Path) -> usize {
        let Ok(entries) = fs::read_dir(dir) else {
            return 0;
        };
        entries
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".source"))
            .count()
    }

    #[test]
    fn codex_official_auth_failure_rolls_back_new_config_toml_and_source_marker() {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        let service = SwitchService::new(paths.clone());

        let config_path = paths.codex_live_config_path();
        let auth_path = paths.codex_auth_config_path();
        let backup_dir = paths.first_write_backup_dir();
        let settings = CodexProviderSettings::OfficialApiKey {
            api_key: "sk-openai-official".to_string(),
            model: Some("gpt-5.4".to_string()),
            model_reasoning_effort: None,
        };

        let broken_auth = b"{broken auth after toml";
        let err = service
            .write_codex_official_api_key_with_hook(
                "OpenAI 官方",
                &settings,
                "sk-openai-official",
                || {
                    fs::write(&auth_path, broken_auth).expect("inject broken auth.json");
                },
            )
            .expect_err("auth failure must return error");

        assert!(matches!(err, CoreError::LiveConfigParse { .. }));
        assert!(
            !config_path.exists(),
            "newly created config.toml must be removed on rollback"
        );
        assert_eq!(
            count_source_markers(&backup_dir),
            0,
            "newly created .source marker must not remain stranded after rollback"
        );
        assert_eq!(
            fs::read(&auth_path).expect("read injected auth"),
            broken_auth
        );
    }

    #[test]
    fn codex_official_auth_failure_preserves_concurrent_config_toml_edit() {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");
        let config_path = paths.codex_live_config_path();
        let auth_path = paths.codex_auth_config_path();
        fs::write(&config_path, "approval_policy = \"on-request\"\n").expect("seed config.toml");

        let service = SwitchService::new(paths);
        let settings = CodexProviderSettings::OfficialApiKey {
            api_key: "sk-openai-official".to_string(),
            model: Some("gpt-5.4".to_string()),
            model_reasoning_effort: None,
        };

        let concurrent_toml = "approval_policy = \"never\"\nsandbox_mode = \"read-only\"\n";
        let err = service
            .write_codex_official_api_key_with_hook(
                "OpenAI 官方",
                &settings,
                "sk-openai-official",
                || {
                    fs::write(&config_path, concurrent_toml).expect("simulate concurrent edit");
                    fs::write(&auth_path, b"{broken auth").expect("inject broken auth.json");
                },
            )
            .expect_err("auth failure must return error");

        assert!(matches!(err, CoreError::LiveConfigParse { .. }));
        assert_eq!(
            fs::read_to_string(&config_path).expect("read config.toml"),
            concurrent_toml,
            "rollback must not clobber concurrent external edit to config.toml"
        );
    }

    #[test]
    fn update_active_codex_relay_to_official_rolls_back_config_and_auth_on_store_failure() {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        fs::create_dir_all(&paths.codex_config_dir).expect("create codex dir");

        let config_path = paths.codex_live_config_path();
        let auth_path = paths.codex_auth_config_path();
        let backup_dir = paths.first_write_backup_dir();
        let original_auth = b"{\"auth_mode\":\"chatgpt\",\"tokens\":{\"access_token\":\"tok\"}}\n";
        fs::write(&auth_path, original_auth).expect("seed oauth auth.json");

        let service = SwitchService::new(paths);
        let added = service
            .add_provider(CreateProviderInput {
                name: "主力 Codex 中转".to_string(),
                spec: ProviderSpec::Codex(CodexProviderSettings::ThirdPartyRelay {
                    base_url: "https://relay.example.com/v1".to_string(),
                    api_key: "sk-relay-123".to_string(),
                    wire_api: "responses".to_string(),
                    model: Some("gpt-5.4".to_string()),
                    model_reasoning_effort: Some("high".to_string()),
                }),
            })
            .expect("add relay");
        let id = added.providers[0].id.clone();

        service
            .switch_provider(TargetAgent::Codex, &id)
            .expect("switch relay active");
        let relay_toml_before = fs::read(&config_path).expect("read relay config.toml");

        // Edit Active Relay -> Official, but simulate store persistence failure after live writes.
        let update_input = UpdateProviderInput {
            id,
            name: "切换失败的官方".to_string(),
            spec: ProviderSpec::Codex(CodexProviderSettings::OfficialApiKey {
                api_key: "sk-openai-stranded-check".to_string(),
                model: Some("o3".to_string()),
                model_reasoning_effort: None,
            }),
        };
        let err = service
            .update_provider_with_save_hook(update_input, || {
                Err(CoreError::Io("simulated store save failure".to_string()))
            })
            .expect_err("simulated save failure must fail update");

        assert!(matches!(err, CoreError::Io(_)));
        assert_eq!(
            fs::read(&config_path).expect("read rolled back config.toml"),
            relay_toml_before
        );
        assert_eq!(
            fs::read(&auth_path).expect("read rolled back auth.json"),
            original_auth,
            "OPENAI_API_KEY must not remain stranded in auth.json after rollback"
        );

        // Only config.toml's pre-existing First-Write Backup marker should remain; auth.json's
        // newly created marker must have been cleaned up on rollback.
        let auth_markers = fs::read_dir(&backup_dir)
            .expect("read backup dir")
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().contains("auth.json"))
            .count();
        assert_eq!(auth_markers, 0);
    }

    #[test]
    fn update_active_codex_relay_to_official_removes_newly_created_auth_json_on_store_failure() {
        let tmp = TempDir::new().expect("tempdir");
        let paths = test_paths(&tmp);
        let service = SwitchService::new(paths.clone());

        let added = service
            .add_provider(CreateProviderInput {
                name: "无登录中转".to_string(),
                spec: ProviderSpec::Codex(CodexProviderSettings::ThirdPartyRelay {
                    base_url: "https://relay.example.com/v1".to_string(),
                    api_key: "sk-relay-no-auth".to_string(),
                    wire_api: "responses".to_string(),
                    model: Some("gpt-5.4".to_string()),
                    model_reasoning_effort: None,
                }),
            })
            .expect("add relay");
        let id = added.providers[0].id.clone();

        service
            .switch_provider(TargetAgent::Codex, &id)
            .expect("switch relay");

        let config_path = paths.codex_live_config_path();
        let auth_path = paths.codex_auth_config_path();
        assert!(!auth_path.exists());
        let relay_toml_before = fs::read(&config_path).expect("read relay toml");

        let update_input = UpdateProviderInput {
            id,
            name: "转为官方".to_string(),
            spec: ProviderSpec::Codex(CodexProviderSettings::OfficialApiKey {
                api_key: "sk-openai-new".to_string(),
                model: Some("gpt-5.4".to_string()),
                model_reasoning_effort: None,
            }),
        };
        let err = service
            .update_provider_with_save_hook(update_input, || {
                Err(CoreError::Io("simulated store save failure".to_string()))
            })
            .expect_err("simulated save failure must fail update");

        assert!(matches!(err, CoreError::Io(_)));
        assert_eq!(
            fs::read(&config_path).expect("read rolled back config.toml"),
            relay_toml_before
        );
        assert!(
            !auth_path.exists(),
            "newly created auth.json must be removed on rollback"
        );
    }
}
