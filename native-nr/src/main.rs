#[cfg(feature = "persisted")]
mod cache;
mod infer;
mod model;
mod parity;
mod probe;
use anyhow::{Result, ensure};
use burn::tensor::{Device, FloatDType, wgpu::WgpuBackend};
use std::path::Path;

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    #[cfg(feature = "persisted")]
    if matches!(
        args.get(1).map(String::as_str),
        Some("cache-store-write" | "cache-store-read")
    ) {
        ensure!(args.len() == 3, "cache-store-write/read <private-root>");
        cubecl_environment::environment::set_root(std::path::PathBuf::from(&args[2]));
        cubecl_environment::environment::activate("cache-store-check");
        let mut store = cubecl_environment::environment::store::<String, String>(
            cubecl_environment::environment::StoreOptions::new()
                .storage(cubecl_environment::environment::Namespace::new(
                    "jspe-check",
                ))
                .cache(cubecl_environment::environment::CacheOption::Eager),
        );
        let key = "F32-fixed-shape".to_string();
        let value = "same-value-across-processes".to_string();
        if args[1] == "cache-store-write" {
            store
                .insert(key.clone(), value.clone())
                .map_err(|_| anyhow::anyhow!("Cache insert failed"))?;
            store.sync();
        }
        ensure!(
            store.get(&key) == Some(&value),
            "Persistent value was not recovered"
        );
        println!(
            "{}",
            serde_json::json!({"scope":"CPU-only typed cache store","mode":args[1],"verdict":"GREEN"})
        );
        return Ok(());
    }
    #[cfg(feature = "persisted")]
    if matches!(
        args.get(1).map(String::as_str),
        Some("cache-lock-hold" | "cache-lock-check")
    ) {
        let _guard = cache::guard()?;
        println!(
            "{}",
            serde_json::json!({"scope":"CPU-only exclusive cache lock","mode":args[1],"pid":std::process::id(),"verdict":"GREEN"})
        );
        if args[1] == "cache-lock-hold" {
            std::thread::sleep(std::time::Duration::from_secs(4));
        }
        return Ok(());
    }
    #[cfg(feature = "persisted")]
    if args.get(1).map(String::as_str) == Some("cache-transaction-check") {
        ensure!(args.len() == 3, "cache-transaction-check <private-root>");
        std::fs::create_dir_all(&args[2])?;
        let mut rows = vec![];
        for multiprocess in [false, true] {
            let file =
                std::path::PathBuf::from(&args[2]).join(format!("transaction-{multiprocess}.db"));
            ensure!(!file.exists(), "Preserve previous diagnostic database");
            let result = (|| -> Result<()> {
                let db = cubecl_environment::future::block_on(
                    turso::Builder::new_local(file.to_str().unwrap())
                        .experimental_multiprocess_wal(multiprocess)
                        .build(),
                )?;
                let mut connection = db.connect()?;
                cubecl_environment::future::block_on(
                    connection.pragma_query("synchronous = NORMAL", |_| Ok(())),
                )?;
                cubecl_environment::future::block_on(connection.execute(
                    "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
                    (),
                ))?;
                let transaction =
                    cubecl_environment::future::block_on(connection.transaction_with_behavior(
                        turso::transaction::TransactionBehavior::Immediate,
                    ))?;
                let mut query = cubecl_environment::future::block_on(
                    transaction.query("SELECT value FROM meta WHERE key = 'probe'", ()),
                )?;
                let _ = cubecl_environment::future::block_on(query.next())?;
                drop(query);
                cubecl_environment::future::block_on(transaction.commit())?;
                Ok(())
            })();
            rows.push(serde_json::json!({"multiprocessWal":multiprocess,"success":result.is_ok(),"error":result.err().map(|e|format!("{e:#}")),"fileBytes":std::fs::metadata(file)?.len()}));
        }
        println!(
            "{}",
            serde_json::json!({"scope":"CPU-only Turso schema/transaction discrimination; no GPU/model","checks":rows})
        );
        return Ok(());
    }
    #[cfg(feature = "persisted")]
    if args.get(1).map(String::as_str) == Some("cache-check") {
        ensure!(args.len() == 3, "cache-check <private-cache-root>");
        cubecl_environment::environment::set_root(std::path::PathBuf::from(&args[2]));
        cubecl_environment::environment::activate("cache-check");
        let result = cubecl_environment::persistence::Database::open_at(
            &std::path::PathBuf::from(&args[2]).join("cache-check.db"),
            cubecl_environment::persistence::Access::ReadWrite,
        );
        println!(
            "{}",
            serde_json::json!({"scope":"Official environment open, no GPU/model initialization","population":1,"GREEN":usize::from(result.is_ok()),"RED":usize::from(result.is_err()),"uninspected":0,"error":result.err()})
        );
        return Ok(());
    }
    ensure!(
        args.len() >= 2,
        "Usage: jspe-native-nr info | operators <manifest> <out> | network <weights> <fixtures> <out>"
    );
    if args[1] == "bypass" {
        ensure!(args.len() == 4, "bypass <input-manifest> <out>");
        println!(
            "{}",
            infer::bypass(Path::new(&args[2]), Path::new(&args[3]))?
        );
        return Ok(());
    }
    #[cfg(feature = "persisted")]
    let _cache_guard = cache::guard()?;
    let (mut device, setup) = Device::wgpu_options()
        .graphics_api(WgpuBackend::Vulkan)
        .init_with_setup()?;
    device.configure(FloatDType::F32)?;
    let info = setup.adapter.get_info();
    let limits = setup.device.limits();
    ensure!(
        format!("{:?}", info.device_type) != "Cpu",
        "CPU fallback is not a native GPU result"
    );
    let adapter = serde_json::json!({"name":info.name,"vendor":info.vendor,"device":info.device,"type":format!("{:?}",info.device_type),"backend":format!("{:?}",setup.backend),"driver":info.driver,"driverInfo":info.driver_info,"maxStorageBufferBindingSize":limits.max_storage_buffer_binding_size,"maxBufferSize":limits.max_buffer_size,"dtype":"F32","fusion":false,"autotune":cfg!(feature="tuned"),"nativeSpirvFeature":cfg!(feature="native-spirv")});
    if args[1] == "info" {
        println!("{}", adapter);
        return Ok(());
    }
    let report = match args[1].as_str() {
        "validate" if args.len() == 5 => {
            let weights = Path::new(&args[2]);
            let fixtures = Path::new(&args[3]);
            let out = Path::new(&args[4]);
            std::fs::create_dir_all(out)?;
            let operators = parity::run(
                &fixtures.join("operators/manifest.json"),
                &out.join("operators"),
                &device,
                adapter.clone(),
            )?;
            ensure!(operators["RED"] == 0, "Operator reference gate failed");
            let network = model::verify(
                weights,
                &fixtures.join("network/manifest.json"),
                &out.join("network"),
                &device,
                adapter.clone(),
            )?;
            ensure!(network["RED"] == 0, "Network reference gate failed");
            let tiles = model::tiles(
                weights,
                &fixtures.join("tiles/manifest.json"),
                &out.join("tiles"),
                &device,
                adapter,
            )?;
            let groups = [operators, network, tiles];
            let population: u64 = groups
                .iter()
                .map(|r| r["population"].as_u64().unwrap())
                .sum();
            let green: u64 = groups.iter().map(|r| r["GREEN"].as_u64().unwrap()).sum();
            let report = serde_json::json!({"scope":"Existing operator/network/tile reference suites, separate groups retained; not actual full RAW", "population":population,"GREEN":green,"RED":population-green,"uninspected":0,"groups":groups});
            std::fs::write(out.join("report.json"), serde_json::to_vec_pretty(&report)?)?;
            report
        }
        "probe-tile" | "stage-tile" if args.len() == 6 => probe::run(
            Path::new(&args[2]),
            Path::new(&args[3]),
            Path::new(&args[4]),
            Path::new(&args[5]),
            &device,
            adapter,
            args[1] == "stage-tile",
        )?,
        "operators" if args.len() == 4 => {
            parity::run(Path::new(&args[2]), Path::new(&args[3]), &device, adapter)?
        }
        "network" if args.len() == 5 => model::verify(
            Path::new(&args[2]),
            Path::new(&args[3]),
            Path::new(&args[4]),
            &device,
            adapter,
        )?,
        "tiles" if args.len() == 5 => model::tiles(
            Path::new(&args[2]),
            Path::new(&args[3]),
            Path::new(&args[4]),
            &device,
            adapter,
        )?,
        "infer" if args.len() == 5 => infer::run(
            Path::new(&args[2]),
            Path::new(&args[3]),
            Path::new(&args[4]),
            &device,
            adapter,
        )?,
        _ => anyhow::bail!("Unknown command or arguments"),
    };
    println!("{}", serde_json::to_string_pretty(&report)?);
    ensure!(
        report["verdict"] == "GREEN" || (report["RED"] == 0 && report["uninspected"] == 0),
        "Native validation failed"
    );
    device.memory_cleanup();
    Ok(())
}
