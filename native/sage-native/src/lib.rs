#![deny(clippy::all)]

mod vault_sync;
mod win32_host;

use napi_derive::napi;

pub use vault_sync::*;
pub use win32_host::*;

#[napi(object)]
pub struct NativeEngineInfo {
    pub engine: String,
    pub version: String,
    pub arch: String,
    pub worker_threads: u32,
    pub win32_native: bool,
    pub vault_sync_native: bool,
}

#[napi]
pub fn get_native_engine_info() -> NativeEngineInfo {
    NativeEngineInfo {
        engine: "rust-napi".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        arch: std::env::consts::ARCH.to_string(),
        worker_threads: vault_sync::vault_worker_threads() as u32,
        win32_native: cfg!(windows),
        vault_sync_native: true,
    }
}
