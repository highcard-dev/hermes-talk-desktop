use crate::Config;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, Command, Stdio},
    sync::{mpsc, Mutex},
    time::Duration,
};

pub fn validate(cfg: &Config) -> Result<(), String> {
    let host = &cfg.host;
    if host.starts_with('-')
        || host.len() > 255
        || !host
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"@.-_:".contains(&c))
        || cfg.identity.contains(['\n', '\r', '\0'])
        || cfg.port == 0 && host.is_empty()
    {
        return Err("Check SSH host or local dashboard port".into());
    }
    Ok(())
}
fn entry(cfg: &Config) -> Result<keyring::Entry, String> {
    keyring::Entry::new(
        "dev.highcard.hermes-talk-desktop",
        &format!("{}:{}", cfg.host, cfg.port),
    )
    .map_err(|_| "Credential store unavailable".into())
}
pub fn store(cfg: &Config, secret: &str) -> Result<(), String> {
    if !secret.is_empty() {
        entry(cfg)?
            .set_password(secret)
            .map_err(|_| "Cannot save credential")?;
    }
    Ok(())
}
fn credential(cfg: &Config) -> Result<String, String> {
    match entry(cfg)?.get_password() {
        Ok(v) => Ok(v),
        Err(keyring::Error::NoEntry) => Ok(String::new()),
        Err(_) => Err("Cannot read credential".into()),
    }
}
struct Pipe {
    child: Child,
    rx: mpsc::Receiver<String>,
}
impl Drop for Pipe {
    fn drop(&mut self) {
        self.child.stdin.take();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Pipe {
    fn open(cfg: &Config) -> Result<Self, String> {
        validate(cfg)?;
        let mut cmd = Command::new("ssh");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.args([
            "-T",
            "-oBatchMode=yes",
            "-oStrictHostKeyChecking=yes",
            "-oConnectTimeout=10",
            "-oServerAliveInterval=15",
            "-oServerAliveCountMax=2",
            "-oClearAllForwardings=yes",
            "-oForwardAgent=no",
        ]);
        if cfg.port > 0 {
            cmd.arg("-p").arg(cfg.port.to_string());
        }
        if !cfg.identity.is_empty() {
            cmd.arg("-i").arg(&cfg.identity);
        }
        let script = include_str!("bridge.py").replace('\'', "'\"'\"'");
        let mut child = cmd
            .arg("--")
            .arg(&cfg.host)
            .arg(format!("python3 -u -c '{script}'"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Install OpenSSH client")?;
        let out = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::sync_channel(2);
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if line.starts_with('{') && tx.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Self { child, rx })
    }
    fn request(&mut self, msg: Value) -> Result<Value, String> {
        writeln!(self.child.stdin.as_mut().unwrap(), "{msg}").map_err(|_| "SSH disconnected")?;
        let line = self
            .rx
            .recv_timeout(Duration::from_secs(215))
            .map_err(|_| "SSH unavailable. Check known hosts, key and Hermes serve support.")?;
        let mut envelope: Value =
            serde_json::from_str(&line).map_err(|_| "Invalid Hermes response")?;
        if envelope["expired"] == true {
            return Err("SSH session expired".into());
        }
        if let Some(code) = envelope["error"].as_u64() {
            return Err(problem(code));
        }
        Ok(envelope["value"].take())
    }
}
fn problem(code: u64) -> String {
    match code {
        401 | 403 => "Check the session or Talk token".into(),
        404 => "Enable the Hermes Talk plugin".into(),
        503 => "Configure Hermes Talk voice credentials".into(),
        _ => format!("Hermes Talk returned HTTP {code}"),
    }
}
#[derive(Default)]
pub struct Access(Mutex<Option<(String, Pipe)>>);
impl Access {
    pub fn request(
        &self,
        cfg: &Config,
        route: &str,
        body: Value,
        secret: Option<String>,
    ) -> Result<Value, String> {
        validate(cfg)?;
        if !matches!(route, "status" | "session" | "runs" | "tool" | "memory") {
            return Err("Unknown route".into());
        }
        let body = if route == "session" {
            if cfg.options.get("working") == Some(&Value::Bool(false)) {
                json!({"desktopWorking":false})
            } else {
                json!({})
            }
        } else {
            body
        };
        let raw = match secret.filter(|s| !s.is_empty()) {
            Some(v) => v,
            None => credential(cfg)?,
        };
        let (session, talk) = raw.split_once('\n').unwrap_or(("", &raw));
        if cfg.host.is_empty() {
            let client = reqwest::blocking::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(60))
                .build()
                .map_err(|_| "Cannot create client")?;
            let url = format!(
                "http://127.0.0.1:{}/api/plugins/hermes-talk/{route}",
                cfg.port
            );
            let req = if matches!(route, "status" | "runs") {
                client.get(url)
            } else {
                client.post(url).json(&body)
            };
            let res = req
                .header("X-Hermes-Session-Token", session)
                .header("X-Talk-Token", talk)
                .send()
                .map_err(|_| "Local dashboard unreachable")?;
            if !res.status().is_success() {
                return Err(problem(res.status().as_u16().into()));
            }
            return res.json().map_err(|_| "Invalid local response".into());
        }
        let id = serde_json::to_string(cfg).unwrap();
        let mut slot = self.0.lock().unwrap();
        let reuse = slot
            .as_mut()
            .is_some_and(|(key, pipe)| *key == id && matches!(pipe.child.try_wait(), Ok(None)));
        if !reuse {
            *slot = Some((id.clone(), Pipe::open(cfg)?));
        }
        let message = json!({"route":route,"body":body,"talk":talk});
        let mut result = slot.as_mut().unwrap().1.request(message.clone());
        // Recreate a stale tunnel once. Tool calls can have side effects and are never replayed.
        if reuse
            && !matches!(route, "tool" | "runs")
            && result.as_ref().is_err_and(|e| e.starts_with("SSH "))
        {
            slot.take();
            *slot = Some((id, Pipe::open(cfg)?));
            result = slot.as_mut().unwrap().1.request(message);
        }
        if result.is_err() && route != "memory" {
            slot.take();
        }
        result
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn loopback_session_is_authenticated_and_unbound() {
        use std::{io::Read, net::TcpListener};
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let cfg = Config {
            port: server.local_addr().unwrap().port(),
            ..Default::default()
        };
        let task = std::thread::spawn(move || {
            let (mut socket, _) = server.accept().unwrap();
            let mut reader = BufReader::new(&socket);
            let mut headers = String::new();
            while !headers.ends_with("\r\n\r\n") {
                assert_ne!(reader.read_line(&mut headers).unwrap(), 0);
            }
            assert!(headers.starts_with("POST /api/plugins/hermes-talk/session "));
            assert!(headers
                .to_ascii_lowercase()
                .contains("x-hermes-session-token: session"));
            assert!(headers.to_ascii_lowercase().contains("x-talk-token: talk"));
            let mut body = [0; 2];
            reader.read_exact(&mut body).unwrap();
            assert_eq!(body, *b"{}");
            socket
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}")
                .unwrap();
        });
        let result = Access::default()
            .request(
                &cfg,
                "session",
                json!({"task":"unexpected"}),
                Some("session\ntalk".into()),
            )
            .unwrap();
        assert_eq!(result, json!({}));
        task.join().unwrap();
    }
    #[test]
    fn rejects_options() {
        for host in ["-V", "a b", "a\n", "alias;bad", "u@h|x"] {
            assert!(validate(&Config {
                host: host.into(),
                ..Default::default()
            })
            .is_err());
        }
    }
    #[test]
    #[ignore = "Requires a trusted SSH test host running Hermes Talk"]
    fn live() {
        let cfg = Config {
            host: std::env::var("HERMES_TEST_HOST").unwrap(),
            ..Default::default()
        };
        let conn = Access::default();
        let call = |r| conn.request(&cfg, r, json!({}), Some("\n".into())).unwrap();
        assert_eq!(call("status")["configured"], true);
        assert!(call("session")["clientSecret"]
            .as_str()
            .is_some_and(|s| !s.is_empty()));
    }
}
