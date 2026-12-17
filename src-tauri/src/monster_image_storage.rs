use std::{
    fs,
    path::{Path, PathBuf},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};

pub(crate) fn monster_directory_path(id: &str) -> String {
    format!("images/monsters/{id}")
}

pub(crate) fn monster_image_path(id: &str) -> String {
    format!("{}/main.webp", monster_directory_path(id))
}

pub(crate) fn thumbnail_data_url(app_data_dir: &Path, image_path: Option<&str>) -> Option<String> {
    let relative = image_path?
        .strip_suffix("main.webp")
        .map(|prefix| format!("{prefix}thumb.webp"))?;
    let path = safe_app_path(app_data_dir, &relative)?;
    fs::read(path)
        .ok()
        .map(|bytes| format!("data:image/webp;base64,{}", STANDARD.encode(bytes)))
}

pub(crate) fn main_image_data_url(app_data_dir: &Path, image_path: Option<&str>) -> Option<String> {
    let path = safe_app_path(app_data_dir, image_path?)?;
    fs::read(path)
        .ok()
        .map(|bytes| format!("data:image/webp;base64,{}", STANDARD.encode(bytes)))
}

pub(crate) fn safe_app_path(root: &Path, relative: &str) -> Option<PathBuf> {
    let path = Path::new(relative);
    if path.is_absolute()
        || path
            .components()
            .any(|component| !matches!(component, std::path::Component::Normal(_)))
    {
        return None;
    }
    Some(root.join(path))
}
