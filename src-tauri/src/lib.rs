// Desktop shell. The frontend is the same dist/ the PWA serves; this process
// only supplies the file plugins the browser backend cannot provide with the
// same guarantees.

use tauri_plugin_fs::FsExt;

/// The document a double-click launched us with, if any. Reading argv is the
/// whole of Windows file-association handling.
///
/// Mirrors the frontend's isDocumentName: the current extensions, all
/// registered as associations, plus the legacy names so a
/// document from an older semester still opens.
const DOC_EXTS: [&str; 8] = [
    ".lcirb",
    ".lcirc",
    ".lcirl",
    ".lcirbb",
    ".lcirf",
    ".board.json",
    ".chip.json",
    ".lesson.json",
];

/// Only dialog picks enter the fs scope on their own; without this the
/// frontend is refused both the read and the save back to the launch file.
#[tauri::command]
fn launch_file(app: tauri::AppHandle) -> Option<String> {
    let path = std::env::args().skip(1).find(|a| {
        let lower = a.to_lowercase();
        !a.starts_with('-') && DOC_EXTS.iter().any(|e| lower.ends_with(e))
    })?;
    app.fs_scope().allow_file(&path).ok()?;
    Some(path)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![launch_file])
        // persisted-scope must be registered after fs/dialog: it restores the
        // scopes those plugins granted in an earlier run.
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // A WebView has no tabs to open into, so window.open cannot send the
        // reporter to the screenshot form. Scoped to that one host.
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running Logicuitry");
}
