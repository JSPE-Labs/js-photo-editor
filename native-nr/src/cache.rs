use anyhow::{Context, Result, ensure};
use cubecl_runtime::config::{CubeClRuntimeConfig, RuntimeConfig};
use std::{
    fs::{File, OpenOptions},
    path::PathBuf,
};

// CubeCL's experimental multiprocess WAL is unavailable on the observed
// Windows I/O backend. A single writer must own the cache for its lifetime.
pub fn guard() -> Result<File> {
    #[cfg(feature = "native-spirv")]
    {
        let mut config = CubeClRuntimeConfig::from_current_dir().override_from_env();
        config.compilation.cache = match std::env::var("JSPE_NR_COMPILED_CACHE") {
            Err(std::env::VarError::NotPresent) => true,
            Ok(value) if value == "1" => true,
            Ok(value) if value == "0" => false,
            _ => anyhow::bail!("JSPE_NR_COMPILED_CACHE must be0 or1"),
        };
        CubeClRuntimeConfig::set(config);
    }
    let _ = CubeClRuntimeConfig::get();
    let root = PathBuf::from(
        std::env::var("JSPE_NR_CACHE_DIR")
            .context("persisted build requires an explicit private JSPE_NR_CACHE_DIR")?,
    );
    ensure!(root.is_absolute(), "Cache root must be absolute");
    std::fs::create_dir_all(&root)?;
    cubecl_environment::environment::set_root(root);
    let database = cubecl_environment::environment::path();
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(database.with_extension("exclusive.lock"))?;
    lock.try_lock()
        .map_err(|e| anyhow::anyhow!("Native cache is already owned or cannot be locked: {e}"))?;
    cubecl_environment::persistence::Database::open_at(
        &database,
        cubecl_environment::persistence::Access::ReadWrite,
    )
    .map_err(|e| anyhow::anyhow!("Native cache unavailable: {e}"))?;
    Ok(lock)
}
