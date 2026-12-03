mod config;
mod dsh;
mod failover;
mod global_proxy;
mod import_export;
mod misc;
mod model_fetch;
mod pi;
mod provider;
mod proxy;
mod settings;
mod usage;
mod zcode;

#[cfg(test)]
mod provider_concurrency_tests;
#[cfg(test)]
mod startup_tests;

pub use config::*;
pub use dsh::*;
pub use failover::*;
pub use global_proxy::*;
pub use import_export::*;
pub use misc::*;
pub use model_fetch::*;
pub use pi::*;
pub use provider::*;
pub use proxy::*;
pub use settings::*;
pub use usage::*;
pub use zcode::*;

/// 同步命令在 Tauri 2 里跑在主线程上：要等数据库连接锁（或等切换锁，切换时要拿库）的
/// 命令放到阻塞线程池里跑，避免阻塞 UI 线程。
async fn run_db_task<T, E, F>(
    state: &tauri::State<'_, crate::store::AppState>,
    task: F,
) -> Result<T, String>
where
    T: Send + 'static,
    E: Into<String> + Send + 'static,
    F: FnOnce(&crate::store::AppState) -> Result<T, E> + Send + 'static,
{
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || task(&state))
        .await
        .map_err(|error| format!("数据库任务失败: {error}"))?
        .map_err(Into::into)
}
