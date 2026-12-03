use std::path::Path;

use serde::Serialize;
use serde_json::{Map, Value};

use super::error::CoreError;

struct JsonStyle {
    has_bom: bool,
    crlf: bool,
    trailing_newline: bool,
    indent: Vec<u8>,
}

impl Default for JsonStyle {
    fn default() -> Self {
        Self {
            has_bom: false,
            crlf: false,
            trailing_newline: true,
            indent: b"  ".to_vec(),
        }
    }
}

pub fn patch_json_object<F>(
    path: &Path,
    current: Option<&[u8]>,
    mutate: F,
) -> Result<Vec<u8>, CoreError>
where
    F: FnOnce(&mut Map<String, Value>) -> Result<(), CoreError>,
{
    let (mut root, style) = match current {
        None => (Map::new(), JsonStyle::default()),
        Some(bytes) => {
            let text = decode_utf8(path, bytes)?;
            let (has_bom, body) = match text.strip_prefix('\u{feff}') {
                Some(stripped) => (true, stripped),
                None => (false, text),
            };
            let crlf = body.contains("\r\n");
            let is_empty = body.trim().is_empty();
            let trailing_newline = is_empty || body.ends_with('\n');
            let indent = detect_indent(body);
            let style = JsonStyle {
                has_bom,
                crlf,
                trailing_newline,
                indent,
            };

            let map = if is_empty {
                Map::new()
            } else {
                let parsed: Value =
                    serde_json::from_str(body).map_err(|err| CoreError::LiveConfigParse {
                        path: path.display().to_string(),
                        line: err.line(),
                        column: err.column(),
                        message: err.to_string(),
                    })?;
                match parsed {
                    Value::Object(map) => map,
                    _ => {
                        return Err(CoreError::LiveConfigShape {
                            path: path.display().to_string(),
                            message: "JSON 根节点必须是对象".to_string(),
                        });
                    }
                }
            };
            (map, style)
        }
    };

    mutate(&mut root)?;

    serialize_json_object(&Value::Object(root), &style)
}

pub fn set_string_in_place(map: &mut Map<String, Value>, key: &str, value: String) {
    if let Some(slot) = map.get_mut(key) {
        *slot = Value::String(value);
    } else {
        map.insert(key.to_string(), Value::String(value));
    }
}

pub fn remove_key(map: &mut Map<String, Value>, key: &str) {
    // Under serde_json's preserve_order feature, shift_remove preserves existing key ordering.
    map.shift_remove(key);
}

pub(crate) fn parse_json_object_optional(
    path: &Path,
    current: Option<&[u8]>,
) -> Result<Option<Map<String, Value>>, CoreError> {
    let Some(bytes) = current else {
        return Ok(None);
    };

    let text = decode_utf8(path, bytes)?;
    let body = text.strip_prefix('\u{feff}').unwrap_or(text);
    if body.trim().is_empty() {
        return Ok(Some(Map::new()));
    }

    let parsed: Value = serde_json::from_str(body).map_err(|err| CoreError::LiveConfigParse {
        path: path.display().to_string(),
        line: err.line(),
        column: err.column(),
        message: err.to_string(),
    })?;
    match parsed {
        Value::Object(map) => Ok(Some(map)),
        _ => Err(CoreError::LiveConfigShape {
            path: path.display().to_string(),
            message: "JSON 根节点必须是对象".to_string(),
        }),
    }
}

pub(crate) fn decode_utf8<'a>(path: &Path, bytes: &'a [u8]) -> Result<&'a str, CoreError> {
    std::str::from_utf8(bytes).map_err(|err| {
        let valid_prefix = std::str::from_utf8(&bytes[..err.valid_up_to()]).unwrap_or("");
        let line = valid_prefix.bytes().filter(|&b| b == b'\n').count() + 1;
        let column = valid_prefix
            .rsplit('\n')
            .next()
            .map_or(1, |tail| tail.chars().count() + 1);
        CoreError::LiveConfigParse {
            path: path.display().to_string(),
            line,
            column,
            message: format!("无效的 UTF-8 编码: {err}"),
        }
    })
}

fn detect_indent(body: &str) -> Vec<u8> {
    for line in body.lines() {
        let trimmed_end = line.trim_end_matches('\r');
        if trimmed_end.trim().is_empty() {
            continue;
        }
        if trimmed_end.starts_with('\t') {
            let count = trimmed_end.bytes().take_while(|&b| b == b'\t').count();
            return vec![b'\t'; count];
        }
        if trimmed_end.starts_with(' ') {
            let count = trimmed_end.bytes().take_while(|&b| b == b' ').count();
            return vec![b' '; count];
        }
    }
    b"  ".to_vec()
}

fn serialize_json_object(value: &Value, style: &JsonStyle) -> Result<Vec<u8>, CoreError> {
    let formatter = serde_json::ser::PrettyFormatter::with_indent(&style.indent);
    let mut buf = Vec::new();
    if style.has_bom {
        buf.extend_from_slice("\u{feff}".as_bytes());
    }
    let mut serializer = serde_json::Serializer::with_formatter(&mut buf, formatter);
    value
        .serialize(&mut serializer)
        .map_err(|err| CoreError::Io(format!("序列化 JSON 失败: {err}")))?;

    if style.trailing_newline {
        buf.push(b'\n');
    }

    if style.crlf {
        let mut crlf_buf = Vec::with_capacity(buf.len() + 32);
        for &byte in &buf {
            if byte == b'\n' {
                crlf_buf.push(b'\r');
            }
            crlf_buf.push(byte);
        }
        return Ok(crlf_buf);
    }

    Ok(buf)
}
