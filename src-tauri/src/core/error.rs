use thiserror::Error;

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("{0}")]
    Validation(String),

    #[error("未找到指定的 Provider: {0}")]
    ProviderNotFound(String),

    #[error("无法删除当前生效的 Provider，请先切换至其他 Provider 后再删除")]
    CannotDeleteActiveProvider,

    #[error("当前没有生效的 {0} Provider，请先选择一个 Provider 进行切换")]
    NoActiveProvider(String),

    #[error("当前版本暂不支持该目标代理: {0}")]
    UnsupportedTargetAgent(String),

    #[error("无法确定当前用户主目录路径")]
    HomeDirUnavailable,

    #[error("Provider 存储文件已损坏，已中止操作: {0}")]
    StoreCorrupted(String),

    #[error("实时配置文件语法错误（{path} 第 {line} 行第 {column} 列），已中止写入以保护原文件: {message}")]
    LiveConfigParse {
        path: String,
        line: usize,
        column: usize,
        message: String,
    },

    #[error("实时配置文件结构无效（{path}），已中止写入以保护原文件: {message}")]
    LiveConfigShape { path: String, message: String },

    #[error("实时配置文件在写入期间被外部频繁修改（{path}），请重试")]
    LiveConfigConflict { path: String },

    #[error("文件读写失败: {0}")]
    Io(String),
}
