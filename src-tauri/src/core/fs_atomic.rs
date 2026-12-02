use std::ffi::OsString;
use std::fmt::Write as FmtWrite;
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};

const MAX_SYMLINK_HOPS: usize = 40;
const MAX_TEMP_ATTEMPTS: usize = 16;

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

pub struct StagedFile {
    tmp_path: PathBuf,
    resolved_target: PathBuf,
    committed: bool,
}

impl StagedFile {
    pub fn commit(mut self) -> io::Result<()> {
        commit_staged(&self.tmp_path, &self.resolved_target)?;
        self.committed = true;
        Ok(())
    }
}

impl Drop for StagedFile {
    fn drop(&mut self) {
        if !self.committed {
            let _ = fs::remove_file(&self.tmp_path);
        }
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

pub fn resolve_symlink_target(path: &Path) -> io::Result<PathBuf> {
    let mut current = path.to_path_buf();
    for _ in 0..MAX_SYMLINK_HOPS {
        let meta = match fs::symlink_metadata(&current) {
            Ok(meta) => meta,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(current),
            Err(err) => return Err(err),
        };
        if !meta.file_type().is_symlink() {
            return Ok(current);
        }
        let link_target = fs::read_link(&current)?;
        current = if link_target.is_absolute() {
            link_target
        } else {
            let parent = current.parent().unwrap_or_else(|| Path::new("."));
            parent.join(link_target)
        };
    }

    Err(io::Error::new(
        ErrorKind::InvalidInput,
        "symbolic link resolution exceeded maximum hop limit",
    ))
}

pub fn stage_write(target: &Path, content: &[u8], private: bool) -> io::Result<StagedFile> {
    let resolved = resolve_symlink_target(target)?;
    let parent = resolved
        .parent()
        .ok_or_else(|| io::Error::new(ErrorKind::InvalidInput, "target path has no parent"))?;
    let file_name = resolved
        .file_name()
        .ok_or_else(|| io::Error::new(ErrorKind::InvalidInput, "target path has no file name"))?;

    fs::create_dir_all(parent)?;

    let (tmp_path, mut file) = create_sibling_temp(parent, file_name, private)?;
    let write_result = (|| -> io::Result<()> {
        file.write_all(content)?;
        file.flush()?;
        file.sync_all()?;
        Ok(())
    })();
    drop(file);

    if let Err(err) = write_result {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    if let Err(err) = apply_permissions(&tmp_path, &resolved, private) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    Ok(StagedFile {
        tmp_path,
        resolved_target: resolved,
        committed: false,
    })
}

pub fn atomic_write_private(target: &Path, content: &[u8]) -> io::Result<()> {
    let staged = stage_write(target, content, true)?;
    staged.commit()
}

fn create_sibling_temp(
    parent: &Path,
    file_name: &std::ffi::OsStr,
    private: bool,
) -> io::Result<(PathBuf, fs::File)> {
    #[cfg(not(unix))]
    let _ = private;

    let pid = std::process::id();
    for _ in 0..MAX_TEMP_ATTEMPTS {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let mut tmp_name = OsString::from(file_name);
        tmp_name.push(format!(".tmp.{pid}.{nanos}.{seq}"));
        let tmp_path = parent.join(tmp_name);

        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        if private {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }

        match options.open(&tmp_path) {
            Ok(file) => return Ok((tmp_path, file)),
            Err(err) if err.kind() == ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err),
        }
    }

    Err(io::Error::new(
        ErrorKind::AlreadyExists,
        "failed to allocate unique sibling temporary file",
    ))
}

#[cfg(unix)]
fn apply_permissions(tmp_path: &Path, resolved_target: &Path, private: bool) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;

    if private {
        fs::set_permissions(tmp_path, fs::Permissions::from_mode(0o600))?;
    } else if let Ok(meta) = fs::metadata(resolved_target) {
        fs::set_permissions(tmp_path, meta.permissions())?;
    }
    Ok(())
}

#[cfg(not(unix))]
fn apply_permissions(_tmp_path: &Path, _resolved_target: &Path, _private: bool) -> io::Result<()> {
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn commit_staged(tmp: &Path, resolved_target: &Path) -> io::Result<()> {
    fs::rename(tmp, resolved_target)
}

#[cfg(target_os = "windows")]
fn is_wsl_unc_path(path: &Path) -> bool {
    use std::path::{Component, Prefix};

    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return false;
    };
    let server = match prefix.kind() {
        Prefix::UNC(server, _) | Prefix::VerbatimUNC(server, _) => server,
        _ => return false,
    };
    let lower = server.to_string_lossy().to_ascii_lowercase();
    lower == "wsl$" || lower == "wsl.localhost"
}

#[cfg(target_os = "windows")]
fn encode_wide_null(path: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;

    path.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

#[cfg(target_os = "windows")]
fn is_retryable_rename_err(err: &io::Error) -> bool {
    matches!(
        err.kind(),
        ErrorKind::AlreadyExists | ErrorKind::PermissionDenied
    )
}

#[cfg(target_os = "windows")]
fn commit_staged(tmp: &Path, resolved_target: &Path) -> io::Result<()> {
    use windows_sys::Win32::Storage::FileSystem::ReplaceFileW;

    const WIN32_ERROR_NOT_SUPPORTED: i32 = 50;
    let use_replace_file = !is_wsl_unc_path(resolved_target);
    let target_wide = encode_wide_null(resolved_target);
    let tmp_wide = encode_wide_null(tmp);

    let mut last_err: Option<io::Error> = None;
    for _ in 0..3 {
        if use_replace_file {
            // SAFETY: Both pointers reference valid null-terminated UTF-16 buffers for this call.
            let replaced = unsafe {
                ReplaceFileW(
                    target_wide.as_ptr(),
                    tmp_wide.as_ptr(),
                    std::ptr::null(),
                    0,
                    std::ptr::null(),
                    std::ptr::null(),
                )
            };
            if replaced != 0 {
                return Ok(());
            }
            let err = io::Error::last_os_error();
            let is_not_found = err.kind() == ErrorKind::NotFound;
            let is_not_supported = err.raw_os_error() == Some(WIN32_ERROR_NOT_SUPPORTED);
            if !is_not_found && !is_not_supported {
                return Err(err);
            }
        }

        match fs::rename(tmp, resolved_target) {
            Ok(()) => return Ok(()),
            Err(err) if is_retryable_rename_err(&err) => last_err = Some(err),
            Err(err) => return Err(err),
        }
    }

    Err(last_err.unwrap_or_else(|| {
        io::Error::other("failed to atomically replace target file after retries")
    }))
}
