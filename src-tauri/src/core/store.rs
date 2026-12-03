use std::collections::BTreeMap;
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::domain::{Provider, TargetAgent};
use super::error::CoreError;
use super::fs_atomic::atomic_write_private;

pub const STORE_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderStoreData {
    pub version: u32,
    #[serde(default)]
    pub active_providers: BTreeMap<TargetAgent, String>,
    #[serde(default)]
    pub providers: Vec<Provider>,
}

impl Default for ProviderStoreData {
    fn default() -> Self {
        Self {
            version: STORE_SCHEMA_VERSION,
            active_providers: BTreeMap::new(),
            providers: Vec::new(),
        }
    }
}

pub fn load_store(path: &Path) -> Result<ProviderStoreData, CoreError> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(ProviderStoreData::default()),
        Err(err) => {
            let msg = format!("读取 Provider 存储失败 ({}): {err}", path.display());
            return Err(CoreError::Io(msg));
        }
    };

    let text = match std::str::from_utf8(&bytes) {
        Ok(text) => text,
        Err(err) => return Err(CoreError::StoreCorrupted(format!("UTF-8 解码失败: {err}"))),
    };
    if text.trim().is_empty() {
        return Ok(ProviderStoreData::default());
    }

    let data: ProviderStoreData = match serde_json::from_str(text) {
        Ok(data) => data,
        Err(err) => return Err(CoreError::StoreCorrupted(format!("JSON 解析失败: {err}"))),
    };

    if data.version != STORE_SCHEMA_VERSION {
        let ver = data.version;
        let msg = format!("不支持的存储版本: {ver}（当前支持版本 {STORE_SCHEMA_VERSION}）");
        return Err(CoreError::StoreCorrupted(msg));
    }

    Ok(data)
}

pub fn save_store(path: &Path, data: &ProviderStoreData) -> Result<(), CoreError> {
    let mut bytes = match serde_json::to_vec_pretty(data) {
        Ok(bytes) => bytes,
        Err(err) => return Err(CoreError::Io(format!("序列化 Provider 存储失败: {err}"))),
    };
    bytes.push(b'\n');

    atomic_write_private(path, &bytes).map_err(|err| {
        let msg = format!("保存 Provider 存储失败 ({}): {err}", path.display());
        CoreError::Io(msg)
    })
}
