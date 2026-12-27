use napi::bindgen_prelude::*;
use napi_derive::napi;
use rayon::prelude::*;
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const IGNORED_FILE_NAMES: &[&str] = &[
    "LOCK",
    "SingletonLock",
    "SingletonCookie",
    "SingletonSocket",
    "lockfile",
];

static NEXT_TMP_SEQ: AtomicU64 = AtomicU64::new(1);
static VAULT_POOL: OnceLock<rayon::ThreadPool> = OnceLock::new();

pub fn vault_worker_threads() -> usize {
    thread::available_parallelism()
        .map(|n| n.get().clamp(2, 6))
        .unwrap_or(4)
}

fn get_vault_pool() -> &'static rayon::ThreadPool {
    VAULT_POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(vault_worker_threads())
            .thread_name(|idx| format!("sage-vault-{}", idx))
            .build()
            .expect("failed to build sage-vault rayon pool")
    })
}

#[napi(object)]
pub struct NativeIncrementalSyncStats {
    pub file_count: u32,
    pub total_bytes: f64,
    pub copied_files: u32,
    pub copied_bytes: f64,
    pub elapsed_ms: f64,
}

#[napi(object)]
pub struct NativeCopyDirStats {
    pub file_count: u32,
    pub total_bytes: f64,
    pub elapsed_ms: f64,
}

struct FileJob {
    src: PathBuf,
    dest: PathBuf,
    src_size: u64,
    src_mtime: SystemTime,
}

#[inline]
fn is_ignored_entry_name(name: &str) -> bool {
    IGNORED_FILE_NAMES.contains(&name)
        || name.ends_with(".tmp")
        || name.ends_with(".sage-tmp")
        || name.ends_with(".prism-tmp")
        || name.ends_with("-shm")
}

#[inline]
fn system_time_to_ms(t: SystemTime) -> i128 {
    match t.duration_since(UNIX_EPOCH) {
        Ok(d) => d.as_millis() as i128,
        Err(e) => -(e.duration().as_millis() as i128),
    }
}

#[inline]
fn is_retryable_io_error(err: &io::Error) -> bool {
    if err.kind() == io::ErrorKind::PermissionDenied {
        return true;
    }
    matches!(
        err.raw_os_error(),
        Some(5) | Some(32) | Some(33) // ACCESS_DENIED, SHARING_VIOLATION, LOCK_VIOLATION
    )
}

fn copy_file_with_retry(src: &Path, dest: &Path, attempts: u32) -> io::Result<bool> {
    for i in 0..attempts {
        match fs::copy(src, dest) {
            Ok(_) => return Ok(true),
            Err(err) => {
                if err.kind() == io::ErrorKind::NotFound {
                    return Ok(false);
                }
                if is_retryable_io_error(&err) {
                    if i + 1 < attempts {
                        thread::sleep(Duration::from_millis(90 * (i as u64 + 1)));
                        continue;
                    }
                    return Ok(false);
                }
                return Err(err);
            }
        }
    }
    Ok(false)
}

fn set_file_modified(path: &Path, mtime: SystemTime) {
    if let Ok(file) = OpenOptions::new().write(true).open(path) {
        let _ = file.set_modified(mtime);
    }
}

fn copy_file_atomic_preserve_mtime(
    src: &Path,
    dest: &Path,
    src_mtime: SystemTime,
) -> io::Result<bool> {
    let seq = NEXT_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let mut tmp_os = dest.as_os_str().to_os_string();
    tmp_os.push(format!(".{}.{}.sage-tmp", pid, seq));
    let tmp_dest = PathBuf::from(tmp_os);

    let copied_to_tmp = copy_file_with_retry(src, &tmp_dest, 3)?;
    if !copied_to_tmp {
        let _ = fs::remove_file(&tmp_dest);
        return Ok(false);
    }

    set_file_modified(&tmp_dest, src_mtime);

    if fs::rename(&tmp_dest, dest).is_ok() {
        return Ok(true);
    }

    // SMB occasionally rejects atomic overwrite rename; fall back to direct copy
    let _ = fs::remove_file(&tmp_dest);
    let direct_ok = copy_file_with_retry(src, dest, 3)?;
    if direct_ok {
        set_file_modified(dest, src_mtime);
    }
    Ok(direct_ok)
}

fn is_incremental_file_unchanged(
    src: &Path,
    dest: &Path,
    src_size: u64,
    src_mtime: SystemTime,
) -> bool {
    let dest_meta = match fs::metadata(dest) {
        Ok(m) => m,
        Err(_) => return false,
    };
    if !dest_meta.is_file() || dest_meta.len() != src_size {
        return false;
    }

    let dest_mtime = match dest_meta.modified() {
        Ok(t) => t,
        Err(_) => return false,
    };

    let src_ms = system_time_to_ms(src_mtime);
    let dest_ms = system_time_to_ms(dest_mtime);
    if (dest_ms - src_ms).abs() >= 2 {
        return false;
    }

    // Guard against Windows coarse clock ticks where an in-place same-size edit occurs
    // within the same millisecond quantum as the previous sync on small config/DB files.
    let now_ms = system_time_to_ms(SystemTime::now());
    if src_size <= 256 * 1024 && (now_ms - src_ms).abs() < 2000 {
        match (fs::read(src), fs::read(dest)) {
            (Ok(a), Ok(b)) => return a == b,
            _ => return false,
        }
    }

    true
}

fn plan_incremental_tree(
    src_dir: &Path,
    dest_dir: &Path,
    ignored_dirs: &HashSet<String>,
    prune_removed: bool,
    jobs: &mut Vec<FileJob>,
) -> io::Result<()> {
    let entries = match fs::read_dir(src_dir) {
        Ok(rd) => rd,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(()),
        // Never run prune_removed with an empty live_names set on transient read errors!
        Err(err) => return Err(err),
    };

    fs::create_dir_all(dest_dir)?;

    let mut live_names: HashSet<String> = HashSet::new();
    let mut subdirs: Vec<(PathBuf, PathBuf)> = Vec::new();

    for entry_res in entries {
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => continue,
        };
        let file_name = entry.file_name();
        let name_str = file_name.to_string_lossy();
        if is_ignored_entry_name(&name_str) {
            continue;
        }

        let file_type = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };

        if file_type.is_dir() && ignored_dirs.contains(name_str.as_ref()) {
            continue;
        }

        live_names.insert(name_str.into_owned());
        let src_path = entry.path();
        let dest_path = dest_dir.join(&file_name);

        if file_type.is_dir() {
            subdirs.push((src_path, dest_path));
        } else if file_type.is_file() {
            if let Ok(meta) = fs::metadata(&src_path) {
                let mtime = meta.modified().unwrap_or(UNIX_EPOCH);
                jobs.push(FileJob {
                    src: src_path,
                    dest: dest_path,
                    src_size: meta.len(),
                    src_mtime: mtime,
                });
            }
        }
    }

    if prune_removed {
        if let Ok(dest_entries) = fs::read_dir(dest_dir) {
            for d_entry in dest_entries.flatten() {
                let d_name = d_entry.file_name();
                let d_str = d_name.to_string_lossy();
                if d_str == "meta.json" {
                    continue;
                }
                if d_str.ends_with(".sage-tmp") || d_str.ends_with(".prism-tmp") {
                    let _ = fs::remove_file(d_entry.path());
                    continue;
                }
                if !live_names.contains(d_str.as_ref()) {
                    let p = d_entry.path();
                    if p.is_dir() {
                        let _ = fs::remove_dir_all(&p);
                    } else {
                        let _ = fs::remove_file(&p);
                    }
                }
            }
        }
    }

    for (sub_src, sub_dest) in subdirs {
        plan_incremental_tree(&sub_src, &sub_dest, ignored_dirs, prune_removed, jobs)?;
    }

    Ok(())
}

fn run_sync_dir_incremental(
    src_dir: &Path,
    dest_dir: &Path,
    ignored_dirs: &HashSet<String>,
    prune_removed: bool,
) -> io::Result<NativeIncrementalSyncStats> {
    let started = Instant::now();
    let mut jobs: Vec<FileJob> = Vec::new();
    plan_incremental_tree(src_dir, dest_dir, ignored_dirs, prune_removed, &mut jobs)?;

    let file_count = AtomicU64::new(0);
    let total_bytes = AtomicU64::new(0);
    let copied_files = AtomicU64::new(0);
    let copied_bytes = AtomicU64::new(0);

    let pool = get_vault_pool();
    let result: io::Result<()> = pool.install(|| {
        jobs.par_iter().try_for_each(|job| {
            if is_incremental_file_unchanged(&job.src, &job.dest, job.src_size, job.src_mtime) {
                file_count.fetch_add(1, Ordering::Relaxed);
                total_bytes.fetch_add(job.src_size, Ordering::Relaxed);
                return Ok(());
            }

            if copy_file_atomic_preserve_mtime(&job.src, &job.dest, job.src_mtime)? {
                file_count.fetch_add(1, Ordering::Relaxed);
                total_bytes.fetch_add(job.src_size, Ordering::Relaxed);
                copied_files.fetch_add(1, Ordering::Relaxed);
                copied_bytes.fetch_add(job.src_size, Ordering::Relaxed);
            }
            Ok(())
        })
    });
    result?;

    Ok(NativeIncrementalSyncStats {
        file_count: file_count.load(Ordering::Relaxed).min(u32::MAX as u64) as u32,
        total_bytes: total_bytes.load(Ordering::Relaxed) as f64,
        copied_files: copied_files.load(Ordering::Relaxed).min(u32::MAX as u64) as u32,
        copied_bytes: copied_bytes.load(Ordering::Relaxed) as f64,
        elapsed_ms: started.elapsed().as_secs_f64() * 1000.0,
    })
}

fn plan_tolerant_copy_tree(
    src_dir: &Path,
    dest_dir: &Path,
    ignored_dirs: &HashSet<String>,
    jobs: &mut Vec<(PathBuf, PathBuf, u64)>,
) -> io::Result<()> {
    fs::create_dir_all(dest_dir)?;
    let entries = match fs::read_dir(src_dir) {
        Ok(rd) => rd,
        Err(_) => return Ok(()),
    };

    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if is_ignored_entry_name(&name_str) {
            continue;
        }
        let ft = match entry.file_type() {
            Ok(t) => t,
            Err(_) => continue,
        };
        if ft.is_dir() && ignored_dirs.contains(name_str.as_ref()) {
            continue;
        }

        let src_path = entry.path();
        let dest_path = dest_dir.join(&name);

        if ft.is_dir() {
            let _ = plan_tolerant_copy_tree(&src_path, &dest_path, ignored_dirs, jobs);
        } else if ft.is_file() {
            if let Ok(meta) = fs::metadata(&src_path) {
                jobs.push((src_path, dest_path, meta.len()));
            }
        }
    }
    Ok(())
}

fn run_copy_dir_tolerant(
    src_dir: &Path,
    dest_dir: &Path,
    ignored_dirs: &HashSet<String>,
) -> io::Result<NativeCopyDirStats> {
    let started = Instant::now();
    let mut jobs: Vec<(PathBuf, PathBuf, u64)> = Vec::new();
    plan_tolerant_copy_tree(src_dir, dest_dir, ignored_dirs, &mut jobs)?;

    let file_count = AtomicU64::new(0);
    let total_bytes = AtomicU64::new(0);

    let pool = get_vault_pool();
    let result: io::Result<()> = pool.install(|| {
        jobs.par_iter().try_for_each(|(src, dest, size)| {
            if copy_file_with_retry(src, dest, 3)? {
                file_count.fetch_add(1, Ordering::Relaxed);
                total_bytes.fetch_add(*size, Ordering::Relaxed);
            }
            Ok(())
        })
    });
    result?;

    Ok(NativeCopyDirStats {
        file_count: file_count.load(Ordering::Relaxed).min(u32::MAX as u64) as u32,
        total_bytes: total_bytes.load(Ordering::Relaxed) as f64,
        elapsed_ms: started.elapsed().as_secs_f64() * 1000.0,
    })
}

fn compute_dir_size_parallel(dir: &Path) -> u64 {
    let meta = match fs::metadata(dir) {
        Ok(m) => m,
        Err(_) => return 0,
    };
    if meta.is_file() {
        return meta.len();
    }
    if !meta.is_dir() {
        return 0;
    }

    let entries: Vec<fs::DirEntry> = match fs::read_dir(dir) {
        Ok(rd) => rd.flatten().collect(),
        Err(_) => return 0,
    };

    entries
        .into_par_iter()
        .map(|entry| {
            let ft = match entry.file_type() {
                Ok(t) => t,
                Err(_) => return 0,
            };
            if ft.is_dir() {
                compute_dir_size_parallel(&entry.path())
            } else if ft.is_file() {
                entry.metadata().map(|m| m.len()).unwrap_or(0)
            } else {
                0
            }
        })
        .sum()
}

pub struct SyncDirIncrementalTask {
    src_dir: PathBuf,
    dest_dir: PathBuf,
    ignored_dirs: HashSet<String>,
    prune_removed: bool,
}

impl Task for SyncDirIncrementalTask {
    type Output = NativeIncrementalSyncStats;
    type JsValue = NativeIncrementalSyncStats;

    fn compute(&mut self) -> Result<Self::Output> {
        run_sync_dir_incremental(
            &self.src_dir,
            &self.dest_dir,
            &self.ignored_dirs,
            self.prune_removed,
        )
        .map_err(|e| Error::from_reason(format!("syncDirIncremental failed: {}", e)))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

pub struct CopyDirTolerantTask {
    src_dir: PathBuf,
    dest_dir: PathBuf,
    ignored_dirs: HashSet<String>,
}

impl Task for CopyDirTolerantTask {
    type Output = NativeCopyDirStats;
    type JsValue = NativeCopyDirStats;

    fn compute(&mut self) -> Result<Self::Output> {
        run_copy_dir_tolerant(&self.src_dir, &self.dest_dir, &self.ignored_dirs)
            .map_err(|e| Error::from_reason(format!("copyDirTolerant failed: {}", e)))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

pub struct ComputeDirSizeTask {
    dir_path: PathBuf,
}

impl Task for ComputeDirSizeTask {
    type Output = f64;
    type JsValue = f64;

    fn compute(&mut self) -> Result<Self::Output> {
        let pool = get_vault_pool();
        let bytes = pool.install(|| compute_dir_size_parallel(&self.dir_path));
        Ok(bytes as f64)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn sync_dir_incremental_native(
    src_dir: String,
    dest_dir: String,
    ignored_dirs: Vec<String>,
    prune_removed: bool,
) -> AsyncTask<SyncDirIncrementalTask> {
    AsyncTask::new(SyncDirIncrementalTask {
        src_dir: PathBuf::from(src_dir),
        dest_dir: PathBuf::from(dest_dir),
        ignored_dirs: ignored_dirs.into_iter().collect(),
        prune_removed,
    })
}

#[napi]
pub fn copy_dir_tolerant_native(
    src_dir: String,
    dest_dir: String,
    ignored_dirs: Vec<String>,
) -> AsyncTask<CopyDirTolerantTask> {
    AsyncTask::new(CopyDirTolerantTask {
        src_dir: PathBuf::from(src_dir),
        dest_dir: PathBuf::from(dest_dir),
        ignored_dirs: ignored_dirs.into_iter().collect(),
    })
}

#[napi]
pub fn compute_directory_size_native(dir_path: String) -> AsyncTask<ComputeDirSizeTask> {
    AsyncTask::new(ComputeDirSizeTask {
        dir_path: PathBuf::from(dir_path),
    })
}
