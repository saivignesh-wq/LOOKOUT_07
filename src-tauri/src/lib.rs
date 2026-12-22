mod ffmpeg;
#[cfg(feature = "native-cpp")]
mod native_ffi;
mod plugins;
mod project_io;
mod updater;

use std::sync::Mutex;
use tauri::{window::Color, Manager, WebviewWindow, Window};

#[tauri::command]
fn window_minimize(window: Window) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_is_maximized(window: Window) -> Result<bool, String> {
    window.is_maximized().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_toggle_maximize(window: Window) -> Result<bool, String> {
    let is_max = window.is_maximized().map_err(|e| e.to_string())?;
    if is_max {
        window.unmaximize().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn window_close(window: Window) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_start_dragging(window: Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_set_intro_mode(window: WebviewWindow, intro_active: bool) -> Result<(), String> {
    if intro_active {
        let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
        window.set_shadow(false).map_err(|e| e.to_string())?;
    } else {
        let _ = window.set_background_color(Some(Color(8, 9, 11, 255)));
        window.set_shadow(true).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            if let Some(main_window) = app.get_webview_window("main") {
                let _ = main_window.set_background_color(Some(Color(0, 0, 0, 0)));
                let _ = main_window.set_shadow(false);
            }
            Ok(())
        })
        .manage(Mutex::new(ffmpeg::ExportJobRegistry::default()));

    #[cfg(feature = "native-cpp")]
    let builder = builder
        .manage(native_ffi::NativeTaskRegistry::default())
        .invoke_handler(tauri::generate_handler![
            window_minimize,
            window_is_maximized,
            window_toggle_maximize,
            window_close,
            window_start_dragging,
            window_set_intro_mode,
            ffmpeg::detect_ffmpeg_capabilities,
            ffmpeg::probe_media_file,
            ffmpeg::start_ffmpeg_export,
            ffmpeg::push_ffmpeg_frame,
            ffmpeg::push_ffmpeg_audio_wav,
            ffmpeg::finalize_ffmpeg_export,
            ffmpeg::cancel_ffmpeg_export,
            project_io::select_export_folder,
            project_io::reveal_in_explorer,
            project_io::save_project_package,
            project_io::load_project_package,
            plugins::list_native_plugins,
            plugins::verify_plugin_sha256,
            updater::check_updates,
            updater::check_signed_tauri_update,
            updater::download_and_install_update,
            updater::relaunch_application,
            native_ffi::native_get_abi_info,
            native_ffi::native_cancel_task,
            native_ffi::native_gaussian_blur_rgba8,
            native_ffi::native_alpha_over_rgba8,
            native_ffi::native_color_grade_f32,
            native_ffi::native_audio_gain_limit_f32,
            native_ffi::native_unsharp_mask_rgba8,
            native_ffi::native_chroma_key_rgba8,
            native_ffi::native_apply_lut3d_f32,
            native_ffi::native_audio_biquad_eq_f32,
        ]);

    #[cfg(not(feature = "native-cpp"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        window_minimize,
        window_is_maximized,
        window_toggle_maximize,
        window_close,
        window_start_dragging,
        window_set_intro_mode,
        ffmpeg::detect_ffmpeg_capabilities,
        ffmpeg::probe_media_file,
        ffmpeg::start_ffmpeg_export,
        ffmpeg::push_ffmpeg_frame,
        ffmpeg::push_ffmpeg_audio_wav,
        ffmpeg::finalize_ffmpeg_export,
        ffmpeg::cancel_ffmpeg_export,
        project_io::select_export_folder,
        project_io::reveal_in_explorer,
        project_io::save_project_package,
        project_io::load_project_package,
        plugins::list_native_plugins,
        plugins::verify_plugin_sha256,
        updater::check_updates,
        updater::check_signed_tauri_update,
        updater::download_and_install_update,
        updater::relaunch_application,
    ]);

    builder
        .build(tauri::generate_context!())
        .expect("error while building LOOKOUT desktop application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                #[cfg(feature = "native-cpp")]
                if let Some(reg) = app_handle.try_state::<native_ffi::NativeTaskRegistry>() {
                    reg.cancel_all();
                }
                if let Some(state) = app_handle.try_state::<Mutex<ffmpeg::ExportJobRegistry>>() {
                    if let Ok(mut guard) = state.lock() {
                        guard.cleanup_all();
                    }
                }
            }
        });
}
