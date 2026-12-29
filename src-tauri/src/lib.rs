mod auth;
mod backups;
mod bank_login;
mod database_file;
mod fints;
mod http;
mod instance;
mod key_file;
mod keychain;
mod protection;
mod removal;
mod scalable;
mod screen_lock;
mod secret;
mod security;
#[cfg(test)]
mod test_folder;
mod umzug;
mod update;
mod vault;

use tauri::Manager;

/// Zugangsdaten, Bankabrufe und Programme sind nur für das Hauptfenster da, nie für das
/// Anmeldefenster mit der fremden Bankseite.
pub(crate) fn ensure_main_window(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == "main" {
        Ok(())
    } else {
        Err("Dieser Befehl ist nur im Hauptfenster erlaubt".to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    security::forbid_core_dumps();
    let mut context = tauri::generate_context!();
    // Ein Entwicklungsbau bekommt eigene Daten und rührt die der installierten App nie an.
    if cfg!(debug_assertions) {
        context.config_mut().identifier.push_str(".dev");
    }
    let identifier = context.config().identifier.clone();
    keychain::init(&identifier);
    umzug::run(&identifier);
    if let Some(code) = removal::handle_command_line(&identifier) {
        std::process::exit(code);
    }
    if update::take_new_name() {
        return;
    }

    tauri::Builder::default()
        .manage(protection::Unlocked::default())
        .manage(backups::Picked::default())
        .manage(key_file::Chosen::default())
        .manage(update::Found::default())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            app.manage(instance::claim(&protection::config_folder(app.handle())?));
            screen_lock::watch(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            protection::protection_status,
            protection::protection_unlock,
            protection::protection_lock,
            protection::protection_start_over,
            protection::protection_set_password,
            protection::protection_code,
            protection::protection_renew_code,
            protection::protection_encrypt_old_backups,
            backups::create_backup,
            backups::list_backups,
            backups::pick_backup,
            backups::restore_backup,
            backups::delete_backups,
            backups::backup_folders,
            backups::choose_backup_folder,
            backups::forget_backup_folder,
            security::security_check,
            removal::removal_preview,
            removal::remove_thesarium,
            removal::show_thesarium_program,
            update::update_check,
            update::update_download,
            update::update_install,
            update::must_move_to_applications,
            update::move_to_applications,
            vault::set_api_credential,
            vault::vault_overview,
            vault::vault_set_enable_banking,
            vault::vault_set_comdirect,
            vault::vault_set_session,
            vault::vault_delete,
            http::http_request,
            fints::fints_banks,
            fints::fints_allow_login,
            fints::fints_open,
            fints::fints_continue,
            fints::fints_save,
            fints::fints_forget,
            fints::fints_close,
            key_file::pick_key_file,
            key_file::trash_key_file,
            scalable::scalable_program,
            scalable::scalable_approve,
            scalable::scalable_cli,
            bank_login::open_bank_page,
            bank_login::open_bank_login,
            bank_login::close_bank_login
        ])
        .run(context)
        .expect("error while running tauri application");
}
