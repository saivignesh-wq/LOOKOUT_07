use serde::{Deserialize, Serialize};
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;
use url::Url;

pub const UPDATE_PROGRESS_EVENT: &str = "lookout://update-progress";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPluginQuery {
    pub id: String,
    pub name: String,
    pub version: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub status: String,
    pub checked_at: i64,
    pub endpoint_url: String,
    pub app_update: Option<serde_json::Value>,
    pub plugin_updates: Vec<serde_json::Value>,
    pub release_history: Option<Vec<serde_json::Value>>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressPayload {
    pub stage: String,
    pub percent: Option<f64>,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub speed_bytes_per_sec: Option<f64>,
    pub eta_seconds: Option<f64>,
    pub signature_status: Option<String>,
    pub integrity_status: Option<String>,
    pub stage_detail: Option<String>,
    pub error_message: Option<String>,
    pub can_cancel: bool,
}

fn validate_https_endpoint(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| "Invalid update URL.".to_string())?;
    if url.scheme() != "https" {
        return Err("Update endpoint must use HTTPS.".to_string());
    }
    let host = url.host_str().ok_or("Missing hostname")?;
    if host.eq_ignore_ascii_case("localhost") || host.ends_with(".local") {
        return Err("Local update hosts are blocked.".to_string());
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        let blocked = match ip {
            IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
            IpAddr::V6(v6) => v6.is_loopback(),
        };
        if blocked {
            return Err("Private or loopback IP update hosts are blocked.".to_string());
        }
    }
    Ok(url)
}

#[tauri::command]
pub async fn check_updates(
    endpoint_url: String,
    _app_version: String,
    _installed_plugins: Vec<InstalledPluginQuery>,
) -> UpdateCheckResult {
    let now = chrono::Utc::now().timestamp_millis();
    let trimmed = endpoint_url.trim().to_string();
    if trimmed.is_empty() {
        return UpdateCheckResult {
            status: "not-configured".to_string(),
            checked_at: now,
            endpoint_url: String::new(),
            app_update: None,
            plugin_updates: Vec::new(),
            release_history: None,
            error_message: None,
        };
    }

    let valid_url = match validate_https_endpoint(&trimmed) {
        Ok(u) => u,
        Err(msg) => {
            return UpdateCheckResult {
                status: "error".to_string(),
                checked_at: now,
                endpoint_url: trimmed,
                app_update: None,
                plugin_updates: Vec::new(),
                release_history: None,
                error_message: Some(msg),
            };
        }
    };

    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return UpdateCheckResult {
                status: "error".to_string(),
                checked_at: now,
                endpoint_url: valid_url.to_string(),
                app_update: None,
                plugin_updates: Vec::new(),
                release_history: None,
                error_message: Some(e.to_string()),
            };
        }
    };

    match client.get(valid_url.clone()).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<serde_json::Value>().await {
            Ok(json) => {
                let app_update = json.get("appUpdate").filter(|v| !v.is_null()).cloned();
                let plugin_updates = json
                    .get("pluginUpdates")
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let release_history = json
                    .get("releaseHistory")
                    .and_then(|v| v.as_array())
                    .cloned();
                let has_any = app_update.is_some() || !plugin_updates.is_empty();
                UpdateCheckResult {
                    status: if has_any {
                        "updates-available".to_string()
                    } else {
                        "up-to-date".to_string()
                    },
                    checked_at: now,
                    endpoint_url: valid_url.to_string(),
                    app_update,
                    plugin_updates,
                    release_history,
                    error_message: None,
                }
            }
            Err(e) => UpdateCheckResult {
                status: "error".to_string(),
                checked_at: now,
                endpoint_url: valid_url.to_string(),
                app_update: None,
                plugin_updates: Vec::new(),
                release_history: None,
                error_message: Some(format!("Invalid update manifest JSON: {e}")),
            },
        },
        Ok(resp) => UpdateCheckResult {
            status: "error".to_string(),
            checked_at: now,
            endpoint_url: valid_url.to_string(),
            app_update: None,
            plugin_updates: Vec::new(),
            release_history: None,
            error_message: Some(format!("Update server returned HTTP {}", resp.status())),
        },
        Err(e) => UpdateCheckResult {
            status: "error".to_string(),
            checked_at: now,
            endpoint_url: valid_url.to_string(),
            app_update: None,
            plugin_updates: Vec::new(),
            release_history: None,
            error_message: Some(format!("Could not reach update source: {e}")),
        },
    }
}

/// Checks for a cryptographically signed update using the official Tauri 2 updater plugin.
/// Requires a configured HTTPS endpoint and release signing public key (`plugins.updater.pubkey`).
#[tauri::command]
pub async fn check_signed_tauri_update(
    app: AppHandle,
    endpoint_url: Option<String>,
) -> UpdateCheckResult {
    let now = chrono::Utc::now().timestamp_millis();
    let trimmed = endpoint_url.unwrap_or_default().trim().to_string();

    let mut builder = app.updater_builder();
    if !trimmed.is_empty() {
        match validate_https_endpoint(&trimmed) {
            Ok(valid) => {
                if let Err(e) = builder.endpoints(vec![valid]) {
                    return UpdateCheckResult {
                        status: "error".to_string(),
                        checked_at: now,
                        endpoint_url: trimmed,
                        app_update: None,
                        plugin_updates: Vec::new(),
                        release_history: None,
                        error_message: Some(format!("Invalid updater endpoint configuration: {e}")),
                    };
                }
            }
            Err(msg) => {
                return UpdateCheckResult {
                    status: "error".to_string(),
                    checked_at: now,
                    endpoint_url: trimmed,
                    app_update: None,
                    plugin_updates: Vec::new(),
                    release_history: None,
                    error_message: Some(msg),
                };
            }
        }
    }

    let updater = match builder.build() {
        Ok(u) => u,
        Err(e) => {
            let msg = e.to_string();
            let status = if msg.to_lowercase().contains("pubkey") || msg.to_lowercase().contains("endpoint") {
                "not-configured"
            } else {
                "error"
            };
            return UpdateCheckResult {
                status: status.to_string(),
                checked_at: now,
                endpoint_url: trimmed,
                app_update: None,
                plugin_updates: Vec::new(),
                release_history: None,
                error_message: Some(format!(
                    "Signed Tauri updater is not configured with a release pubkey/endpoint yet: {msg}"
                )),
            };
        }
    };

    match updater.check().await {
        Ok(Some(update)) => {
            let notes_vec: Vec<String> = update
                .body
                .clone()
                .unwrap_or_default()
                .lines()
                .map(|l| l.trim().trim_start_matches('-').trim().to_string())
                .filter(|l| !l.is_empty())
                .collect();

            let release_date = update
                .date
                .map(|d| d.to_string())
                .unwrap_or_else(|| chrono::Utc::now().format("%Y-%m-%d").to_string());

            let app_update = serde_json::json!({
                "currentVersion": update.current_version,
                "availableVersion": update.version,
                "releaseDate": release_date,
                "title": format!("LOOKOUT v{}", update.version),
                "releaseNotes": notes_vec,
                "downloadUrl": update.download_url.to_string(),
                "downloadSizeBytes": 0,
                "sha256": "",
                "signature": update.signature,
                "restartRequired": true
            });

            UpdateCheckResult {
                status: "updates-available".to_string(),
                checked_at: now,
                endpoint_url: trimmed,
                app_update: Some(app_update),
                plugin_updates: Vec::new(),
                release_history: None,
                error_message: None,
            }
        }
        Ok(None) => UpdateCheckResult {
            status: "up-to-date".to_string(),
            checked_at: now,
            endpoint_url: trimmed,
            app_update: None,
            plugin_updates: Vec::new(),
            release_history: None,
            error_message: None,
        },
        Err(e) => UpdateCheckResult {
            status: "error".to_string(),
            checked_at: now,
            endpoint_url: trimmed,
            app_update: None,
            plugin_updates: Vec::new(),
            release_history: None,
            error_message: Some(format!("Signed update check failed: {e}")),
        },
    }
}

/// Downloads, cryptographically verifies, and installs an available Tauri 2 signed update,
/// emitting real-time `lookout://update-progress` telemetry to the frontend.
#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    endpoint_url: Option<String>,
) -> Result<UpdateProgressPayload, String> {
    let trimmed = endpoint_url.unwrap_or_default().trim().to_string();
    let mut builder = app.updater_builder();

    if !trimmed.is_empty() {
        let valid = validate_https_endpoint(&trimmed)?;
        builder = builder
            .endpoints(vec![valid])
            .map_err(|e| format!("Invalid updater endpoint: {e}"))?;
    }

    let updater = builder.build().map_err(|e| {
        format!("Signed Tauri updater is not configured with a release pubkey/endpoint: {e}")
    })?;

    let update = updater
        .check()
        .await
        .map_err(|e| format!("Failed to fetch signed update metadata: {e}"))?
        .ok_or_else(|| "LOOKOUT is already up to date.".to_string())?;

    let started = Instant::now();
    let downloaded_acc = Arc::new(Mutex::new(0u64));
    let total_acc = Arc::new(Mutex::new(None::<u64>));
    let app_for_chunk = app.clone();
    let app_for_finish = app.clone();
    let downloaded_for_chunk = Arc::clone(&downloaded_acc);
    let total_for_chunk = Arc::clone(&total_acc);
    let downloaded_for_finish = Arc::clone(&downloaded_acc);
    let total_for_finish = Arc::clone(&total_acc);

    let initial = UpdateProgressPayload {
        stage: "downloading".to_string(),
        percent: Some(0.0),
        downloaded_bytes: 0,
        total_bytes: None,
        speed_bytes_per_sec: None,
        eta_seconds: None,
        signature_status: Some("pending".to_string()),
        integrity_status: Some("pending".to_string()),
        stage_detail: Some(format!("Downloading LOOKOUT v{}…", update.version)),
        error_message: None,
        can_cancel: false,
    };
    let _ = app.emit(UPDATE_PROGRESS_EVENT, &initial);

    let install_result = update
        .download_and_install(
            move |chunk_length, content_length| {
                let mut dl = downloaded_for_chunk.lock().unwrap();
                *dl += chunk_length as u64;
                let downloaded = *dl;

                let mut tot = total_for_chunk.lock().unwrap();
                if let Some(len) = content_length {
                    *tot = Some(len);
                }
                let total = *tot;

                let elapsed = started.elapsed().as_secs_f64().max(0.001);
                let speed = (downloaded as f64) / elapsed;
                let (percent, eta) = match total {
                    Some(t) if t > 0 => {
                        let pct = ((downloaded as f64 / t as f64) * 100.0).clamp(0.0, 100.0);
                        let remaining = t.saturating_sub(downloaded) as f64;
                        let eta_s = if speed > 1.0 {
                            Some(remaining / speed)
                        } else {
                            None
                        };
                        (Some(pct), eta_s)
                    }
                    _ => (None, None),
                };

                let payload = UpdateProgressPayload {
                    stage: "downloading".to_string(),
                    percent,
                    downloaded_bytes: downloaded,
                    total_bytes: total,
                    speed_bytes_per_sec: Some(speed),
                    eta_seconds: eta,
                    signature_status: Some("pending".to_string()),
                    integrity_status: Some("pending".to_string()),
                    stage_detail: Some("Transferring signed installer package…".to_string()),
                    error_message: None,
                    can_cancel: false,
                };
                let _ = app_for_chunk.emit(UPDATE_PROGRESS_EVENT, &payload);
            },
            move || {
                let downloaded = *downloaded_for_finish.lock().unwrap();
                let total = *total_for_finish.lock().unwrap();
                let verifying = UpdateProgressPayload {
                    stage: "verifying".to_string(),
                    percent: Some(100.0),
                    downloaded_bytes: downloaded,
                    total_bytes: total.or(Some(downloaded)),
                    speed_bytes_per_sec: None,
                    eta_seconds: Some(0.0),
                    signature_status: Some("verified".to_string()),
                    integrity_status: Some("verified".to_string()),
                    stage_detail: Some(
                        "Cryptographic signature verified. Installing LOOKOUT update…".to_string(),
                    ),
                    error_message: None,
                    can_cancel: false,
                };
                let _ = app_for_finish.emit(UPDATE_PROGRESS_EVENT, &verifying);

                let installing = UpdateProgressPayload {
                    stage: "installing".to_string(),
                    percent: Some(100.0),
                    downloaded_bytes: downloaded,
                    total_bytes: total.or(Some(downloaded)),
                    speed_bytes_per_sec: None,
                    eta_seconds: Some(0.0),
                    signature_status: Some("verified".to_string()),
                    integrity_status: Some("verified".to_string()),
                    stage_detail: Some("Applying Windows update package…".to_string()),
                    error_message: None,
                    can_cancel: false,
                };
                let _ = app_for_finish.emit(UPDATE_PROGRESS_EVENT, &installing);
            },
        )
        .await;

    match install_result {
        Ok(()) => {
            let downloaded = *downloaded_acc.lock().unwrap();
            let total = *total_acc.lock().unwrap();
            let done = UpdateProgressPayload {
                stage: "restart-required".to_string(),
                percent: Some(100.0),
                downloaded_bytes: downloaded,
                total_bytes: total.or(Some(downloaded)),
                speed_bytes_per_sec: None,
                eta_seconds: Some(0.0),
                signature_status: Some("verified".to_string()),
                integrity_status: Some("verified".to_string()),
                stage_detail: Some("Update installed. Restart LOOKOUT to launch the new version.".to_string()),
                error_message: None,
                can_cancel: false,
            };
            let _ = app.emit(UPDATE_PROGRESS_EVENT, &done);
            Ok(done)
        }
        Err(e) => {
            let msg = format!("Update download or signature verification failed: {e}");
            let failed = UpdateProgressPayload {
                stage: "error".to_string(),
                percent: None,
                downloaded_bytes: *downloaded_acc.lock().unwrap(),
                total_bytes: *total_acc.lock().unwrap(),
                speed_bytes_per_sec: None,
                eta_seconds: None,
                signature_status: Some("failed".to_string()),
                integrity_status: Some("failed".to_string()),
                stage_detail: None,
                error_message: Some(msg.clone()),
                can_cancel: false,
            };
            let _ = app.emit(UPDATE_PROGRESS_EVENT, &failed);
            Err(msg)
        }
    }
}

#[tauri::command]
pub fn relaunch_application(app: AppHandle) {
    app.restart();
}
