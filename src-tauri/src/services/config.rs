use crate::error::{AppError, AppResult};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn config_dir(app: &AppHandle) -> AppResult<PathBuf> {
    app.path()
        .app_config_dir()
        .map_err(|e| AppError::internal(format!("获取配置目录失败：{e}")))
}

fn backup_dir(app: &AppHandle) -> AppResult<PathBuf> {
    app.path()
        .app_data_dir()
        .map(|p| p.join("backups"))
        .map_err(|e| AppError::internal(format!("获取数据目录失败：{e}")))
}

pub fn default_config() -> Value {
    json!({
        "schemaVersion": 2,
        "version": 1,
        "currentEnvId": null,
        "settings": {
            "lastAdapter": ""
        },
        "environments": []
    })
}

fn merge_defaults(mut value: Value) -> Value {
    let Some(obj) = value.as_object_mut() else {
        return default_config();
    };

    if !obj.contains_key("version") {
        obj.insert("version".to_string(), json!(1));
    }
    if !obj.contains_key("currentEnvId") {
        obj.insert("currentEnvId".to_string(), Value::Null);
    }

    {
        let settings = obj.entry("settings").or_insert_with(|| json!({}));
        match settings.as_object_mut() {
            Some(map) => {
                if !map.contains_key("lastAdapter") {
                    map.insert("lastAdapter".to_string(), json!(""));
                }
            }
            None => *settings = json!({ "lastAdapter": "" }),
        }
    }

    {
        let environments = obj.entry("environments").or_insert_with(|| json!([]));
        if !environments.is_array() {
            *environments = json!([]);
        }
    }

    obj.insert("schemaVersion".to_string(), json!(2));
    value
}

pub fn load(app: &AppHandle, lock: &Mutex<()>) -> AppResult<Value> {
    let _guard = lock
        .lock()
        .map_err(|_| AppError::internal("配置锁异常"))?;

    let file = config_dir(app)?.join("config.json");
    let raw = match fs::read(&file) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(default_config()),
        Err(e) => return Err(AppError::new("CONFIG_READ", format!("读取配置失败：{e}"))),
    };

    let text = String::from_utf8_lossy(&raw);
    let trimmed = text.trim_start_matches('\u{feff}');

    match serde_json::from_str::<Value>(trimmed) {
        Ok(value) if value.is_object() => Ok(merge_defaults(value)),
        Ok(_) | Err(_) => {
            // 配置损坏：备份原文后回退默认配置，不静默丢弃用户文件
            if let Ok(dir) = backup_dir(app) {
                let _ = fs::create_dir_all(&dir);
                let backup = dir.join(format!("config-invalid-{}.json", now_millis()));
                let _ = fs::write(&backup, &raw);
            }
            Ok(default_config())
        }
    }
}

pub fn save(app: &AppHandle, lock: &Mutex<()>, config: &Value) -> AppResult<()> {
    if !config.is_object() {
        return Err(AppError::invalid("配置顶层必须是 JSON 对象"));
    }

    let _guard = lock
        .lock()
        .map_err(|_| AppError::internal("配置锁异常"))?;

    let dir = config_dir(app)?;
    fs::create_dir_all(&dir).map_err(|e| AppError::internal(format!("创建配置目录失败：{e}")))?;

    let text = serde_json::to_string_pretty(config)
        .map_err(|e| AppError::internal(format!("序列化配置失败：{e}")))?;

    fs::write(dir.join("config.json"), text.as_bytes())
        .map_err(|e| AppError::new("CONFIG_WRITE", format!("保存配置失败：{e}")))?;

    Ok(())
}
