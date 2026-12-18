use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::fs;
use std::path::Path;

#[tauri::command]
fn create_project(project_path: String, filename: String) -> Result<String, String> {
    // Validate the project name using the existing naming rules.
    if filename.trim().is_empty()
        || !filename.chars().all(|character| {
            character.is_ascii_alphanumeric()
                || character == '-'
                || character == '_'
                || character == ' '
        })
    {
        return Err("Invalid project filename".into());
    }

    // Ensure the selected parent directory exists.
    let parent_directory = Path::new(&project_path);

    if !parent_directory.is_dir() {
        return Err("Selected directory does not exist".into());
    }

    let project_directory = parent_directory.join(&filename);

    // Create a new directory without overwriting an existing project.
    fs::create_dir(&project_directory).map_err(|error| {
        if error.kind() == std::io::ErrorKind::AlreadyExists {
            format!("Project '{}' already exists", filename)
        } else {
            error.to_string()
        }
    })?;

    // Define the new drawing and attachments paths.
    let attachments_directory = project_directory.join("Attachments");
    let drawing_path = project_directory.join(format!("{}.excalidraw", filename));

    // Initialize a valid empty Excalidraw document.
    let document = serde_json::json!({
        "type": "excalidraw",
        "version": 2,
        "source": "excalibrrr",
        "elements": [],
        "appState": {
            "name": filename,
            "viewBackgroundColor": "#ffffff",
            "gridSize": null
        },
        "files": {}
    });

    // Initialize the project and clean up if creation fails.
    let creation_result = (|| -> Result<(), String> {
        fs::create_dir(&attachments_directory).map_err(|error| error.to_string())?;

        let drawing_json =
            serde_json::to_string_pretty(&document).map_err(|error| error.to_string())?;

        fs::write(&drawing_path, drawing_json).map_err(|error| error.to_string())?;

        Ok(())
    })();

    if let Err(error) = creation_result {
        let _ = fs::remove_file(&drawing_path);
        let _ = fs::remove_dir(&attachments_directory);
        let _ = fs::remove_dir(&project_directory);

        return Err(error);
    }

    // Return the new drawing path to the frontend.
    Ok(drawing_path.to_string_lossy().into_owned())
}

#[tauri::command]
fn save_existing_project(file_path: String, drawing_json: String) -> Result<(), String> {
    // Ensure the destination is an existing Excalidraw file.
    let drawing = Path::new(&file_path);

    if !drawing.is_file() {
        return Err("Project file does not exist".into());
    }

    if drawing.extension().and_then(|extension| extension.to_str()) != Some("excalidraw") {
        return Err("Invalid Excalidraw file extension".into());
    }

    // Validate the drawing before replacing the existing file.
    let document: serde_json::Value =
        serde_json::from_str(&drawing_json).map_err(|error| error.to_string())?;

    if document["type"].as_str() != Some("excalidraw") {
        return Err("Invalid Excalidraw document".into());
    }

    // Write to a temporary file in the same directory, then replace
    // the original only after the write succeeds.
    let temporary = drawing.with_extension("excalidraw.tmp");

    fs::write(&temporary, drawing_json).map_err(|error| error.to_string())?;
    fs::rename(&temporary, drawing).map_err(|error| error.to_string())?;

    Ok(())
}

#[tauri::command]
fn save_project(
    project_path: String,
    filename: String,
    drawing_json: String,
) -> Result<usize, String> {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use std::fs;
    use std::path::Path;

    let document: serde_json::Value =
        serde_json::from_str(&drawing_json).map_err(|e| e.to_string())?;

    let files = document["files"]
        .as_object()
        .ok_or("Missing files collection")?;

    // Validate the drawing name before using it as a directory.
    if filename.is_empty()
        || filename == "."
        || filename == ".."
        || !filename
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ' ')
    {
        return Err("Invalid project filename".into());
    }

    // Create a dedicated folder for this drawing.
    let project = Path::new(&project_path).join(&filename);

    fs::create_dir_all(&project).map_err(|e| e.to_string())?;

    let attachments = project.join("Attachments");
    fs::create_dir_all(&attachments).map_err(|e| e.to_string())?;

    let mut saved = 0;

    for (file_id, file) in files {
        if !file_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err("Invalid attachment ID".into());
        }

        let data_url = file["dataURL"].as_str().ok_or("Missing image dataURL")?;

        let (header, encoded) = data_url.split_once(',').ok_or("Invalid image dataURL")?;

        let extension = match header {
            "data:image/png;base64" => "png",
            "data:image/jpeg;base64" => "jpg",
            "data:image/webp;base64" => "webp",
            "data:image/svg+xml;base64" => "svg",
            _ => return Err(format!("Unsupported image format: {header}")),
        };

        let bytes = STANDARD.decode(encoded).map_err(|e| e.to_string())?;
        let destination = attachments.join(format!("{file_id}.{extension}"));

        if !destination.exists() {
            fs::write(destination, bytes).map_err(|e| e.to_string())?;
            saved += 1;
        }
    }

    let name = project
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("Invalid project directory")?;

    let drawing = project.join(format!("{name}.excalidraw"));
    let temporary = project.join(format!("{name}.excalidraw.tmp"));

    fs::write(&temporary, drawing_json).map_err(|e| e.to_string())?;
    fs::rename(&temporary, &drawing).map_err(|e| e.to_string())?;

    Ok(saved)
}

#[tauri::command]
fn open_project(path: String) -> Result<String, String> {
    // Validate that the selected file is an Excalidraw document.
    let project_file = Path::new(&path);

    if !project_file.is_file() {
        return Err("Project file does not exist".into());
    }

    if project_file
        .extension()
        .and_then(|extension| extension.to_str())
        != Some("excalidraw")
    {
        return Err("Unsupported project file format".into());
    }

    // Read the existing project without modifying it.
    let drawing_json = fs::read_to_string(project_file).map_err(|error| error.to_string())?;

    // Validate the JSON before returning it to the frontend.
    let document: serde_json::Value =
        serde_json::from_str(&drawing_json).map_err(|error| error.to_string())?;

    if document["type"].as_str() != Some("excalidraw") {
        return Err("Invalid Excalidraw document".into());
    }

    Ok(drawing_json)
}

#[tauri::command]
fn read_local_image(path: String) -> Result<String, String> {
    use std::path::Path;

    const MAX_IMAGE_SIZE: u64 = 50 * 1024 * 1024;

    let path = Path::new(&path);

    if !path.is_file() {
        return Err("Image file does not exist".into());
    }

    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mime = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => return Err("Unsupported image format".into()),
    };

    let metadata = fs::metadata(path).map_err(|e| e.to_string())?;

    if metadata.len() > MAX_IMAGE_SIZE {
        return Err("Image exceeds 50 MB limit".into());
    }

    let bytes = fs::read(path).map_err(|e| e.to_string())?;

    Ok(format!("data:{};base64,{}", mime, STANDARD.encode(bytes)))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            save_project,
            read_local_image,
            open_project,
            save_existing_project,
            create_project
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            use tauri::Manager;

            if let Some(window) = app.get_webview_window("main") {
                window.set_zoom(0.8)?;
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
