#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod access;
mod lock;
use access::Access;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, State,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_updater::UpdaterExt;
mod wake;
#[derive(Default, Clone, serde::Serialize, serde::Deserialize)]
pub struct Config {
    #[serde(flatten)]
    options: std::collections::BTreeMap<String, Value>,
    host: String,
    identity: String,
    port: u16,
    phrases: String,
    sensitivity: u8,
    mic: String,
    autostart: bool,
    sound: bool,
    timeout: u32,
}

type Answer<T> = Result<T, String>;
#[derive(Default)]
struct App {
    config: Mutex<Option<Config>>,
    listener: Mutex<Option<wake::Listener>>,
    access: Access,
}
fn path(app: &AppHandle) -> std::path::PathBuf {
    app.path()
        .app_config_dir()
        .expect("user config directory")
        .join("settings.json")
}
#[tauri::command]
fn init(state: State<App>) -> Value {
    json!({"smoke":cfg!(feature="smoke"),"config":*state.config.lock().unwrap(),"devices":wake::devices(),"locked":lock::locked()})
}
#[tauri::command]
async fn request(
    app: AppHandle,
    route: String,
    body: Value,
    config: Option<Config>,
    secret: Option<String>,
) -> Answer<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<App>();
        let cfg = if let ("status", Some(cfg)) = (route.as_str(), config) {
            cfg
        } else {
            state
                .config
                .lock()
                .unwrap()
                .clone()
                .ok_or("Configure Hermes first")?
        };
        #[cfg(feature = "smoke")]
        if route == "tool" {
            return Err("Disabled in audio tests".into());
        }
        state.access.request(&cfg, &route, body, secret)
    })
    .await
    .map_err(|_| "Request failed")?
}
#[tauri::command]
fn save(app: AppHandle, state: State<App>, config: Config, secret: String) -> Answer<()> {
    access::validate(&config)?;
    wake::keywords(
        &config.phrases,
        include_str!("../resources/model/tokens.txt"),
    )?;
    if !(10..=600).contains(&config.timeout) {
        return Err("Use 10–600 seconds".into());
    }
    if config
        .options
        .get("prompt")
        .and_then(Value::as_str)
        .is_some_and(|p| p.chars().count() > 2000)
    {
        return Err("Keep voice instructions under 2,000 characters".into());
    }
    access::store(&config, &secret)?;
    let mgr = app.autolaunch();
    if config.autostart {
        mgr.enable()
    } else if mgr.is_enabled().unwrap_or(false) {
        mgr.disable()
    } else {
        Ok(())
    }
    .map_err(|_| "Cannot change login settings")?;
    let file = path(&app);
    std::fs::create_dir_all(file.parent().unwrap())
        .and_then(|_| std::fs::write(file, serde_json::to_vec(&config).unwrap()))
        .map_err(|_| "Cannot save settings")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path(&app), std::fs::Permissions::from_mode(0o600))
            .map_err(|_| "Cannot protect settings")?;
    }
    *state.config.lock().unwrap() = Some(config);
    Ok(())
}
#[tauri::command]
fn arm(app: AppHandle, state: State<App>, enabled: bool, calling: Option<bool>) {
    #[cfg(feature = "smoke")]
    if enabled {
        if calling == Some(true) {
            std::thread::spawn(move || {
                let path = std::env::var("HERMES_TEST_AUDIO").unwrap();
                let wav = sherpa_onnx::Wave::read(&path).unwrap();
                std::thread::sleep(std::time::Duration::from_millis(700));
                for samples in wav.samples().chunks(480) {
                    app.emit("samples", (wav.sample_rate(), samples)).unwrap();
                    std::thread::sleep(std::time::Duration::from_millis(30));
                }
            });
            return;
        }
        static ATTEMPTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if ATTEMPTED.swap(true, std::sync::atomic::Ordering::SeqCst) {
            app.exit(3);
            return;
        }
        app.emit("armed", ()).unwrap();
        app.emit("wake", ()).unwrap();
        return;
    }
    let mut slot = state.listener.lock().unwrap();
    slot.take();
    if enabled && !lock::locked() {
        if let Some(cfg) = state.config.lock().unwrap().clone() {
            *slot = Some(wake::start(app, cfg, calling.unwrap_or(false)));
        }
    }
}
struct Items {
    memory: MenuItem<tauri::Wry>,
    status: MenuItem<tauri::Wry>,
    call: MenuItem<tauri::Wry>,
    pause: MenuItem<tauri::Wry>,
    update: MenuItem<tauri::Wry>,
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn display(
    app: AppHandle,
    items: State<Items>,
    text: String,
    memory: Option<String>,
    calling: bool,
    paused: bool,
    update: String,
    frame: u8,
) {
    #[cfg(feature = "smoke")]
    {
        println!("State {text}");
        let hangup = std::env::var_os("HERMES_TEST_HANGUP").is_some();
        if (text == "Verified audio" && !hangup) || (text == "Verified hang-up" && hangup) {
            app.exit(0)
        }
        if frame == 3 {
            app.exit(1)
        }
    }
    if let Some(value) = memory {
        let _ = items.memory.set_text(value);
    }
    let _ = items.status.set_text(&text);
    let _ = items.call.set_text(if calling {
        "End conversation"
    } else {
        "Start conversation"
    });
    let _ = items.pause.set_text(if calling {
        if paused {
            "Unmute"
        } else {
            "Mute"
        }
    } else if paused {
        "Resume listening"
    } else {
        "Pause listening"
    });
    let _ = items.update.set_text(if update.is_empty() {
        "Check for updates…"
    } else {
        &update
    });
    if let Some(tray) = app.tray_by_id("talk") {
        let _ = tray.set_tooltip(Some(&text));
        let img = Some(icon(frame, !update.is_empty()));
        let _ = if frame == 0 && update.is_empty() {
            tray.set_icon_templated(img)
        } else {
            tray.set_icon(img)
        };
    }
}
fn icon(frame: u8, badge: bool) -> tauri::image::Image<'static> {
    let mut px = vec![0; 32 * 32 * 4];
    let color = match frame {
        1 => [25, 210, 136, 255],
        2 => [145, 153, 167, 255],
        3 => [245, 146, 42, 255],
        0 if cfg!(target_os = "macos") => [0, 0, 0, 255],
        _ => [56, 202, 187, 255],
    };
    for y in 0i32..32 {
        for x in 0i32..32 {
            let i = ((x + y * 32) * 4) as usize;
            let bar = (x / 6).min(4);
            let height = if frame > 3 {
                4 + ((frame as i32 + bar) % 4) * 3
            } else {
                [4, 9, 14, 9, 4][bar as usize]
            };
            if (x - (bar * 6 + 4)).abs() < 2 && (y - 16).abs() < height {
                px[i..i + 4].copy_from_slice(&color);
            }
            if badge && (x - 26).pow(2) + (y - 5).pow(2) < 25 {
                px[i..i + 4].copy_from_slice(&[80, 150, 255, 255]);
            }
        }
    }
    tauri::image::Image::new_owned(px, 32, 32)
}
#[tauri::command]
async fn upgrade(app: AppHandle, install: bool) -> Answer<Option<String>> {
    let update = app
        .updater()
        .map_err(|_| "Updater unavailable")?
        .check()
        .await
        .map_err(|_| "Update feed unavailable")?;
    if let Some(u) = update {
        if install {
            u.download_and_install(|_, _| {}, || {})
                .await
                .map_err(|_| "Verified installation failed")?;
            app.restart();
        }
        return Ok(Some(u.version));
    }
    Ok(None)
}
fn show(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.set_focus();
    }
}
fn main() {
    #[cfg(feature = "smoke")]
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(235));
        std::process::exit(2);
    });
    let builder = tauri::Builder::default();
    #[cfg(not(feature = "smoke"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)));
    builder
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(App::default())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let h = app.handle();
            #[cfg(feature = "smoke")]
            let cfg = Some(Config {
                host: std::env::var("HERMES_TEST_HOST").unwrap(),
                timeout: 30,
                ..Default::default()
            });
            #[cfg(not(feature = "smoke"))]
            let cfg = std::fs::read(path(h))
                .ok()
                .and_then(|v| serde_json::from_slice(&v).ok());
            if cfg.is_none() {
                show(h)
            }
            *h.state::<App>().config.lock().unwrap() = cfg;
            let item = |id: &str, title: &str| {
                MenuItem::with_id(
                    h,
                    id,
                    title,
                    !matches!(id, "status" | "memory"),
                    None::<&str>,
                )
            };
            let items = Items {
                memory: item("memory", "Memory · checking")?,
                status: item("status", "Hermes Talk")?,
                call: item("call", "Start conversation")?,
                pause: item("pause", "Pause listening")?,
                update: item("update", "Check for updates…")?,
            };
            let menu = Menu::with_items(
                h,
                &[
                    &items.status,
                    &items.memory,
                    &items.call,
                    &items.pause,
                    &item("settings", "Settings…")?,
                    &items.update,
                    &item("quit", "Quit")?,
                ],
            )?;
            h.manage(items);
            TrayIconBuilder::with_id("talk")
                .icon_templated(icon(0, false))
                .menu(&menu)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "quit" => app.exit(0),
                    "settings" => show(app),
                    action => {
                        let _ = app.emit("action", action);
                    }
                })
                .build(app)?;
            let handle = h.clone();
            std::thread::spawn(move || {
                let mut prev = false;
                let mut last = std::time::Instant::now();
                loop {
                    std::thread::sleep(std::time::Duration::from_secs(1));
                    let locked = lock::locked();
                    if locked != prev || last.elapsed().as_secs() > 5 {
                        if locked {
                            handle.state::<App>().listener.lock().unwrap().take();
                        }
                        let _ = handle.emit("lock", locked);
                        prev = locked;
                    }
                    last = std::time::Instant::now();
                }
            });
            Ok(())
        })
        .on_window_event(|w, e| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                let _ = w.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            init, request, save, arm, display, upgrade
        ])
        .run(tauri::generate_context!())
        .expect("Hermes Talk Desktop failed to start");
}
