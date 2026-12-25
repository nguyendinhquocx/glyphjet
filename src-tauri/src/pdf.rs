use std::fs;
use std::io::ErrorKind;
use std::path::Path;

pub fn read_pdf_bytes(path: &str) -> Result<Vec<u8>, String> {
    let path = Path::new(path);
    let is_pdf = path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"));
    if !is_pdf {
        return Err("invalid_ext".to_string());
    }

    let bytes = fs::read(path).map_err(|error| {
        if error.kind() == ErrorKind::NotFound {
            "not_found".to_string()
        } else {
            "read_failed".to_string()
        }
    })?;
    if !bytes.starts_with(b"%PDF-") {
        return Err("invalid_pdf".to_string());
    }

    Ok(bytes)
}

#[derive(serde::Serialize)]
pub struct PickedPdf {
    pub path: String,
    pub name: String,
}

pub async fn pick_pdf_file() -> Option<PickedPdf> {
    let file = rfd::AsyncFileDialog::new()
        .add_filter("PDF", &["pdf"])
        .pick_file()
        .await?;

    Some(PickedPdf {
        path: file.path().to_string_lossy().into_owned(),
        name: file.file_name(),
    })
}

#[cfg(test)]
mod tests {
    use super::read_pdf_bytes;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_path(extension: &str) -> std::path::PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        std::env::temp_dir().join(format!("glyphjet-{unique}.{extension}"))
    }

    #[test]
    fn reads_valid_pdf_bytes_without_json_conversion() {
        let path = temp_path("pdf");
        let expected = b"%PDF-1.7\nfixture";
        fs::write(&path, expected).expect("write fixture");
        let actual = read_pdf_bytes(path.to_str().expect("UTF-8 temp path"));
        let _ = fs::remove_file(&path);
        assert_eq!(actual.expect("valid PDF"), expected);
    }

    #[test]
    fn rejects_wrong_extension_and_fake_pdf_header() {
        let text_path = temp_path("txt");
        fs::write(&text_path, b"%PDF-1.7").expect("write fixture");
        assert_eq!(
            read_pdf_bytes(text_path.to_str().unwrap()),
            Err("invalid_ext".into())
        );
        let _ = fs::remove_file(&text_path);

        let fake_path = temp_path("pdf");
        fs::write(&fake_path, b"not a pdf").expect("write fixture");
        assert_eq!(
            read_pdf_bytes(fake_path.to_str().unwrap()),
            Err("invalid_pdf".into())
        );
        let _ = fs::remove_file(&fake_path);
    }
}
