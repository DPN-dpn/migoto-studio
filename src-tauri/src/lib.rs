mod backups;
mod files;
mod plugins;
mod storage;

#[tauri::command]
fn open_in_browser(url: String) -> Result<(), String> {
  #[cfg(windows)]
  {
    std::process::Command::new("rundll32")
      .args(["url.dll,FileProtocolHandler", &url])
      .spawn()
      .map_err(|e| e.to_string())?;
    Ok(())
  }
  #[cfg(not(windows))]
  {
    Err("Unsupported platform".into())
  }
}

#[tauri::command]
fn relaunch_app(app: tauri::AppHandle) {
  app.restart();
}

#[tauri::command]
fn exit_app(app: tauri::AppHandle) {
  app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  // Keep the WebView2 cache inside the portable data folder (unless a dev environment already set it).
  if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
    let dir = storage::data_dir().join("webview2");
    // SAFETY: called at startup before any other thread is spawned.
    unsafe { std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", dir) };
  }

  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .invoke_handler(tauri::generate_handler![
      files::open_file,
      files::is_directory,
      files::save_file,
      files::read_directory,
      files::show_in_folder,
      files::create_file,
      files::delete_entry,
      storage::load_settings,
      storage::save_settings,
      storage::load_templates,
      storage::save_templates,
      storage::get_data_dir,
      storage::is_portable_mode,
      backups::cleanup_backups,
      backups::get_backup_dir,
      backups::list_backups,
      backups::create_backup,
      plugins::get_plugins_dir,
      plugins::open_plugins_folder,
      plugins::read_binary_file,
      plugins::write_binary_file,
      plugins::launch_installer_and_exit,
      plugins::download_and_install_update,
      plugins::exec_process,
      plugins::list_disk_plugins,
      plugins::save_disk_plugin,
      plugins::reinstall_bundled_plugin,
      plugins::download_file_bytes,
      open_in_browser,
      relaunch_app,
      exit_app,
    ])
    .on_window_event(|window, event| {
      if window.label() == "main" {
        if let tauri::WindowEvent::Destroyed = event {
          use tauri::Manager;
          window.app_handle().exit(0);
        }
      }
    })
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
