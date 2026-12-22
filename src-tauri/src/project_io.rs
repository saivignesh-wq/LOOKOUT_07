use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

fn projects_root_dir() -> PathBuf {
    dirs::document_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("LOOKOUT Projects")
}

#[tauri::command]
pub async fn select_export_folder(app: AppHandle, default_path: Option<String>) -> Result<Option<String>, String> {
    let mut builder = app.dialog().file();
    if let Some(p) = default_path {
        let candidate = PathBuf::from(p);
        if candidate.is_dir() {
            builder = builder.set_directory(candidate);
        }
    }
    let picked = builder.blocking_pick_folder();
    Ok(picked.map(|p| p.to_string()))
}

#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    if path.contains('\0') {
        return Err("Invalid path containing null byte.".to_string());
    }
    let canonical = fs::canonicalize(&path).map_err(|e| format!("Path not found: {e}"))?;
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(format!("/select,{}", canonical.display()))
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let dir = if canonical.is_dir() {
            canonical.as_path()
        } else {
            canonical.parent().unwrap_or(Path::new("/"))
        };
        let _ = Command::new("xdg-open").arg(dir).spawn();
    }
    Ok(())
}

fn validate_project_save_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Invalid project save path.".to_string());
    }
    let path = PathBuf::from(trimmed);
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Project save path must not contain parent directory traversal ('..').".to_string());
    }
    if path.parent().is_none() {
        return Err("Project save path cannot be a bare filesystem root directory.".to_string());
    }
    Ok(path)
}

fn write_atomic(target: &Path, content: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("project");
    let tmp_path = parent.join(format!(".{file_name}.lookout_tmp_{}", Uuid::new_v4()));
    let mut file = File::create(&tmp_path)
        .map_err(|e| format!("Failed creating temporary project file: {e}"))?;
    if let Err(e) = file.write_all(content).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Project save failed: {e}"));
    }
    drop(file);
    if let Err(e) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Project atomic replace failed: {e}"));
    }
    Ok(())
}

#[tauri::command]
pub async fn save_project_package(
    app: AppHandle,
    json_content: String,
    suggested_name: String,
    existing_path: Option<String>,
) -> Result<Option<String>, String> {
    let target = if let Some(existing) = existing_path {
        validate_project_save_path(&existing)?
    } else {
        let root = projects_root_dir();
        let _ = fs::create_dir_all(&root);
        let picked = app
            .dialog()
            .file()
            .set_directory(root)
            .set_file_name(format!("{suggested_name}.lookoutproj.json"))
            .add_filter("LOOKOUT Project", &["json", "lookoutproj"])
            .blocking_save_file();
        match picked {
            Some(fp) => validate_project_save_path(&fp.to_string())?,
            None => return Ok(None),
        }
    };

    write_atomic(&target, json_content.as_bytes())?;
    Ok(Some(target.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn load_project_package(path: String) -> Result<String, String> {
    if path.contains('\0') {
        return Err("Invalid project path containing null byte.".to_string());
    }
    let canonical = fs::canonicalize(&path).map_err(|e| format!("Project file not found: {e}"))?;
    if !canonical.is_file() {
        return Err("Project path is not a file.".to_string());
    }
    fs::read_to_string(&canonical).map_err(|e| format!("Failed reading project file: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_project_save_path_rejects_traversal_and_null() {
        assert!(validate_project_save_path("../secret.json").is_err());
        assert!(validate_project_save_path("/tmp/a/../b.json").is_err());
        assert!(validate_project_save_path("/tmp/a\0b.json").is_err());
        assert!(validate_project_save_path("").is_err());
    }

    #[test]
    fn write_atomic_replaces_existing_file_cleanly() {
        let dir = std::env::temp_dir().join(format!("lookout_atomic_{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("proj.lookoutproj.json");
        write_atomic(&target, br#"{"v":1}"#).unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"v":1}"#);
        write_atomic(&target, br#"{"v":2}"#).unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"v":2}"#);
        let entries: Vec<_> = fs::read_dir(&dir).unwrap().collect();
        assert_eq!(entries.len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }
}
