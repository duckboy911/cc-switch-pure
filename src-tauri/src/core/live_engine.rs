use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use super::error::CoreError;
use super::fs_atomic::{atomic_write_private, resolve_symlink_target, sha256_hex, stage_write};

const MAX_REPLANS: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CreatedBackupFiles {
    pub marker_path: PathBuf,
    pub snapshot_path: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WrittenLiveConfig {
    pub resolved_target: PathBuf,
    pub previous_bytes: Option<Vec<u8>>,
    pub written_digest: String,
    pub created_backup: Option<CreatedBackupFiles>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WriteOutcome {
    Written(WrittenLiveConfig),
    Unchanged,
}

pub fn read_live_config(target: &Path) -> Result<Option<Vec<u8>>, CoreError> {
    let resolved = resolve_symlink_target(target)
        .map_err(|err| io_err("解析实时配置路径失败", target, err))?;
    read_current(&resolved)
}

pub fn safe_write_live_config<F>(
    target: &Path,
    backup_dir: &Path,
    patch_fn: F,
) -> Result<WriteOutcome, CoreError>
where
    F: Fn(Option<&[u8]>) -> Result<Vec<u8>, CoreError>,
{
    safe_write_live_config_with_hook(target, backup_dir, patch_fn, || {})
}

pub fn rollback_live_write(written: &WrittenLiveConfig) {
    let Ok(current) = read_current(&written.resolved_target) else {
        return;
    };
    let current_digest = current.as_deref().map(sha256_hex);
    if current_digest.as_deref() != Some(written.written_digest.as_str()) {
        // Another process modified the file concurrently after our write; do not clobber it.
        return;
    }

    let restored = match &written.previous_bytes {
        Some(bytes) => atomic_write_private(&written.resolved_target, bytes).is_ok(),
        None => match fs::remove_file(&written.resolved_target) {
            Ok(()) => true,
            Err(err) if err.kind() == ErrorKind::NotFound => true,
            Err(_) => false,
        },
    };

    if restored {
        cleanup_created_backup(written.created_backup.as_ref());
    }
}

pub fn rollback_live_writes(written: &[WrittenLiveConfig]) {
    for record in written.iter().rev() {
        rollback_live_write(record);
    }
}

fn safe_write_live_config_with_hook<F, H>(
    target: &Path,
    backup_dir: &Path,
    patch_fn: F,
    mut before_verify: H,
) -> Result<WriteOutcome, CoreError>
where
    F: Fn(Option<&[u8]>) -> Result<Vec<u8>, CoreError>,
    H: FnMut(),
{
    let resolved = resolve_symlink_target(target);
    let resolved_target = resolved.map_err(|err| io_err("解析实时配置路径失败", target, err))?;

    let current = read_current(&resolved_target)?;
    let mut pre_digest = current.as_deref().map(sha256_hex);
    let planned = patch_fn(current.as_deref())?;
    let mut planned_digest = sha256_hex(&planned);

    if pre_digest.as_deref() == Some(planned_digest.as_str()) {
        return Ok(WriteOutcome::Unchanged);
    }

    let mut staged = stage_write(&resolved_target, &planned)
        .map_err(|err| io_err("写入临时配置文件失败", &resolved_target, err))?;

    let mut replans = 0usize;
    loop {
        before_verify();
        let fresh = read_current(&resolved_target)?;
        let fresh_digest = fresh.as_deref().map(sha256_hex);

        if fresh_digest == pre_digest {
            let cur = fresh.as_deref();
            let created_backup = ensure_first_write_backup(backup_dir, &resolved_target, cur)?;
            if let Err(err) = staged.commit() {
                cleanup_created_backup(created_backup.as_ref());
                return Err(io_err("原子替换实时配置文件失败", &resolved_target, err));
            }
            return Ok(WriteOutcome::Written(WrittenLiveConfig {
                resolved_target,
                previous_bytes: fresh,
                written_digest: planned_digest,
                created_backup,
            }));
        }

        replans += 1;
        if replans > MAX_REPLANS {
            return Err(CoreError::LiveConfigConflict {
                path: resolved_target.display().to_string(),
            });
        }

        let next_planned = patch_fn(fresh.as_deref())?;
        let next_digest = sha256_hex(&next_planned);
        if fresh_digest.as_deref() == Some(next_digest.as_str()) {
            return Ok(WriteOutcome::Unchanged);
        }

        let next_staged = stage_write(&resolved_target, &next_planned)
            .map_err(|err| io_err("重新生成临时配置文件失败", &resolved_target, err))?;
        staged = next_staged;
        pre_digest = fresh_digest;
        planned_digest = next_digest;
    }
}

fn read_current(path: &Path) -> Result<Option<Vec<u8>>, CoreError> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(None),
        Err(err) => Err(io_err("读取实时配置文件失败", path, err)),
    }
}

fn ensure_first_write_backup(
    backup_dir: &Path,
    resolved_target: &Path,
    current: Option<&[u8]>,
) -> Result<Option<CreatedBackupFiles>, CoreError> {
    let target_str = resolved_target.to_string_lossy();
    let key_hash = sha256_hex(target_str.as_bytes());
    let key12 = &key_hash[..12];
    let file_name = resolved_target
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "config".to_string());

    let snapshot_path = backup_dir.join(format!("{key12}-{file_name}"));
    let marker_path = backup_dir.join(format!("{key12}-{file_name}.source"));

    if marker_path.exists() {
        return Ok(None);
    }

    let created_snapshot = if let Some(bytes) = current {
        atomic_write_private(&snapshot_path, bytes)
            .map_err(|err| io_err("创建首次写入备份失败", &snapshot_path, err))?;
        Some(snapshot_path)
    } else {
        None
    };

    if let Err(err) = atomic_write_private(&marker_path, target_str.as_bytes()) {
        if let Some(snapshot) = &created_snapshot {
            let _ = fs::remove_file(snapshot);
        }
        return Err(io_err("创建首次写入备份标记失败", &marker_path, err));
    }

    Ok(Some(CreatedBackupFiles {
        marker_path,
        snapshot_path: created_snapshot,
    }))
}

fn cleanup_created_backup(created: Option<&CreatedBackupFiles>) {
    let Some(backup) = created else {
        return;
    };
    let _ = fs::remove_file(&backup.marker_path);
    if let Some(snapshot_path) = &backup.snapshot_path {
        let _ = fs::remove_file(snapshot_path);
    }
    if let Some(parent) = backup.marker_path.parent() {
        let _ = fs::remove_dir(parent);
    }
}

fn io_err(action: &str, path: &Path, err: std::io::Error) -> CoreError {
    CoreError::Io(format!("{action} ({}): {err}", path.display()))
}

#[cfg(test)]
mod tests {
    use serde_json::Value;
    use tempfile::TempDir;

    use super::*;

    use crate::core::json_patch::{patch_json_object, set_string_in_place};

    #[test]
    fn optimistic_hash_replan_preserves_concurrent_external_edit() {
        let tmp = TempDir::new().expect("tempdir");
        let live_path = tmp.path().join("settings.json");
        let backup_dir = tmp.path().join("backups");
        fs::write(&live_path, "{\n  \"hooks\": {\"initial\": true}\n}\n").expect("write initial");

        let mut external_injected = false;
        let outcome = safe_write_live_config_with_hook(
            &live_path,
            &backup_dir,
            |current| {
                patch_json_object(&live_path, current, |root| {
                    set_string_in_place(root, "switched", "yes".to_string());
                    Ok(())
                })
            },
            || {
                if !external_injected {
                    external_injected = true;
                    let concurrent =
                        "{\n  \"hooks\": {\"initial\": true, \"concurrent\": true}\n}\n";
                    fs::write(&live_path, concurrent).expect("write concurrent edit");
                }
            },
        )
        .expect("replan should succeed");

        let WriteOutcome::Written(record) = outcome else {
            panic!("expected WriteOutcome::Written");
        };
        let expected_prev = b"{\n  \"hooks\": {\"initial\": true, \"concurrent\": true}\n}\n";
        assert_eq!(record.previous_bytes.as_deref(), Some(&expected_prev[..]));
        let raw = fs::read_to_string(&live_path).expect("read result");
        let parsed: Value = serde_json::from_str(&raw).expect("parse result");
        assert_eq!(parsed["hooks"]["concurrent"], true);
        assert_eq!(parsed["switched"], "yes");
    }

    #[test]
    fn optimistic_hash_conflict_aborts_after_max_replans_without_leaking_temp_files() {
        let tmp = TempDir::new().expect("tempdir");
        let live_path = tmp.path().join("settings.json");
        let backup_dir = tmp.path().join("backups");
        fs::write(&live_path, "{\n  \"seq\": 0\n}\n").expect("write initial");

        let mut counter = 0usize;
        let err = safe_write_live_config_with_hook(
            &live_path,
            &backup_dir,
            |current| {
                patch_json_object(&live_path, current, |root| {
                    set_string_in_place(root, "switched", "yes".to_string());
                    Ok(())
                })
            },
            || {
                counter += 1;
                let external = format!("{{\n  \"seq\": {counter}\n}}\n");
                fs::write(&live_path, external).expect("write external mutation");
            },
        )
        .expect_err("persistent concurrent modifications must abort");

        assert!(matches!(err, CoreError::LiveConfigConflict { .. }));

        let raw = fs::read_to_string(&live_path).expect("read final");
        let parsed: Value = serde_json::from_str(&raw).expect("parse final");
        assert!(parsed.get("switched").is_none());

        let has_tmp = fs::read_dir(tmp.path())
            .expect("read dir")
            .flatten()
            .any(|e| e.file_name().to_string_lossy().contains(".tmp."));
        assert!(!has_tmp, "staged temp files must be cleaned up on conflict");
    }
}
