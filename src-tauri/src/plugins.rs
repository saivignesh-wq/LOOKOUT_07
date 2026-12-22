use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePluginSummary {
    pub id: String,
    pub manifest_path: String,
    pub sha256: String,
}

fn plugins_root_dir() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("LOOKOUT")
        .join("plugins")
}

#[tauri::command]
pub fn list_native_plugins() -> Result<Vec<NativePluginSummary>, String> {
    let root = plugins_root_dir();
    if !root.exists() {
        return Ok(Vec::new());
    }
    let mut results = Vec::new();
    for entry in fs::read_dir(&root).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let manifest_path = entry.path().join("manifest.json");
        if manifest_path.is_file() {
            if let Ok(bytes) = fs::read(&manifest_path) {
                let mut hasher = Sha256::new();
                hasher.update(&bytes);
                let digest = hex::encode(hasher.finalize());
                let id = entry.file_name().to_string_lossy().to_string();
                results.push(NativePluginSummary {
                    id,
                    manifest_path: manifest_path.to_string_lossy().to_string(),
                    sha256: digest,
                });
            }
        }
    }
    Ok(results)
}

#[tauri::command]
pub fn verify_plugin_sha256(file_path: String, expected_sha256: String) -> Result<bool, String> {
    let root = fs::canonicalize(plugins_root_dir()).map_err(|e| e.to_string())?;
    let target = fs::canonicalize(&file_path).map_err(|e| e.to_string())?;
    if !target.starts_with(&root) {
        return Err("Plugin path outside scoped plugins directory.".to_string());
    }
    let bytes = fs::read(&target).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    let actual = hex::encode(hasher.finalize());
    Ok(actual.eq_ignore_ascii_case(expected_sha256.trim()))
}
