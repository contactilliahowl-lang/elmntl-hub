//! Runs the web app: unpacks Node.js and the app next to the exe, starts it, and talks to it
//! through its input and output (one JSON object per line; see server/panel.js).

use std::fs::File;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

mod bundle {
    include!(concat!(env!("OUT_DIR"), "/bundle.rs"));
}

/// This program. Remembered from the start: an update renames the file while it runs.
pub fn exe() -> PathBuf {
    static EXE: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    EXE.get_or_init(|| std::env::current_exe().unwrap_or_else(|_| "ELMNTL Hub Server.exe".into())).clone()
}
/// The folder the exe is in. Everything stays there: program, data, backups.
pub fn home() -> PathBuf {
    exe().parent().map(Path::to_path_buf).unwrap_or_else(|| ".".into())
}
/// The dev build is the same program in a folder named `dev` (see dev.ps1): its own port and
/// data, no updates, no public address.
pub fn dev() -> bool {
    home().file_name().is_some_and(|n| n.eq_ignore_ascii_case("dev"))
}
pub fn data_dir() -> PathBuf {
    home().join("data")
}
pub fn runtime_dir() -> PathBuf {
    home().join("runtime")
}
pub fn log_file() -> PathBuf {
    runtime_dir().join("server.log")
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Config {
    pub port: u16,
    /// People on the same network may connect.
    pub team: bool,
    /// Anyone with the address may open the sign-in page, from anywhere.
    pub anywhere: bool,
    /// The exe that Windows search opens. Empty: someone switched that off. None: not done yet.
    pub search: Option<String>,
}
impl Default for Config {
    fn default() -> Self {
        Config { port: if dev() { 4601 } else { 4600 }, team: false, anywhere: false, search: None }
    }
}
impl Config {
    fn path() -> PathBuf {
        data_dir().join("hub.json")
    }
    pub fn load() -> Config {
        std::fs::read(Self::path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    pub fn save(&self) -> Result<(), String> {
        std::fs::create_dir_all(data_dir()).map_err(|e| e.to_string())?;
        std::fs::write(Self::path(), serde_json::to_vec_pretty(self).unwrap()).map_err(|e| e.to_string())
    }
}

#[derive(Deserialize, Default, Clone)]
pub struct Status {
    /// The code for creating the owner, while there's nobody yet.
    pub setup: Option<String>,
    pub addresses: Vec<String>,
    pub members: Vec<Member>,
    pub backups: Vec<Backup>,
}
#[derive(Deserialize, Clone)]
pub struct Member {
    pub id: i64,
    pub name: String,
    pub role: String,
    pub active: bool,
    pub last_seen: u64,
    pub online: bool,
}
#[derive(Deserialize, Clone)]
pub struct Backup {
    pub name: String,
    pub bytes: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Msg {
    Ready(#[allow(dead_code)] bool),
    Status(Status),
    Notice(String),
    Error(String),
    Fatal(String),
}

type Log = Arc<Mutex<Option<File>>>;

fn open_log() -> Log {
    let path = log_file();
    if path.metadata().is_ok_and(|m| m.len() > 2_000_000) {
        let _ = std::fs::rename(&path, path.with_extension("old.log"));
    }
    Arc::new(Mutex::new(std::fs::OpenOptions::new().create(true).append(true).open(path).ok()))
}
/// A line in the log from the panel itself.
pub fn note(line: &str) {
    log(&open_log(), line);
}
fn log(to: &Log, line: &str) {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let (h, m, s) = (secs / 3600 % 24, secs / 60 % 60, secs % 60);
    if let Some(f) = to.lock().unwrap().as_mut() {
        let _ = writeln!(f, "{h:02}:{m:02}:{s:02} UTC  {line}");
    }
}

/// Write to a side file first, so a half-written program never gets started.
fn put(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    std::fs::create_dir_all(path.parent().unwrap())?;
    let part = path.with_extension("part");
    std::fs::write(&part, bytes)?;
    std::fs::rename(&part, path)
}

/// Node.js and the app, unpacked when missing. Returns (node.exe, the app's folder).
fn unpack() -> std::io::Result<(PathBuf, PathBuf)> {
    let node = runtime_dir().join(format!("node-{}", bundle::NODE_VERSION)).join("node.exe");
    if !node.metadata().is_ok_and(|m| m.len() == bundle::NODE_SIZE) {
        let mut bytes = Vec::with_capacity(bundle::NODE_SIZE as usize);
        std::io::copy(&mut flate2::read::DeflateDecoder::new(bundle::NODE_Z), &mut bytes)?;
        put(&node, &bytes)?;
    }
    let app = runtime_dir().join(format!("app-{}", bundle::APP_ID));
    for (name, bytes) in bundle::FILES {
        let to = app.join(name);
        if !std::fs::read(&to).is_ok_and(|b| b == *bytes) {
            put(&to, bytes)?;
        }
    }
    // Older versions of the program, left by an update.
    for e in std::fs::read_dir(runtime_dir())?.flatten() {
        let (p, name) = (e.path(), e.file_name().to_string_lossy().into_owned());
        let ours = name.starts_with("app-") || name.starts_with("node-");
        if ours && p != app && Some(p.as_path()) != node.parent() {
            let _ = std::fs::remove_dir_all(p);
        }
    }
    Ok((node, app))
}

pub struct Host {
    child: Child,
    input: Option<ChildStdin>,
    messages: Receiver<Msg>,
    log: Log,
}

impl Host {
    pub fn start(cfg: &Config, wake: impl Fn() + Send + 'static) -> Result<Host, String> {
        std::fs::create_dir_all(runtime_dir()).and_then(|()| std::fs::create_dir_all(data_dir())).map_err(|e| {
            format!("Can't write to {}: {e}. Move the program to a folder of your own.", home().display())
        })?;
        let (node, app) = unpack().map_err(|e| format!("Couldn't unpack the program: {e}"))?;
        let log_to = open_log();
        let mut c = Command::new(&node);
        c.arg("server/index.js")
            .current_dir(&app)
            .env_remove("NODE_OPTIONS")
            .env_remove("SETUP_CODE")
            .env_remove("SECURE_COOKIES")
            .env("PORT", cfg.port.to_string())
            .env("HOST", if cfg.team { "0.0.0.0" } else { "127.0.0.1" })
            .env("DATA_DIR", data_dir())
            .env("HUB_PANEL", "1")
            .env("HUB_DEV", if dev() { "1" } else { "0" })
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let mut child = c.spawn().map_err(|e| format!("Couldn't start: {e}"))?;
        log(&log_to, &format!("---- V{} started on port {}, team access {}", env!("CARGO_PKG_VERSION"), cfg.port, cfg.team));

        let (tx, messages) = channel();
        let (out, err) = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
        let l = log_to.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                match line.strip_prefix('@').and_then(|j| serde_json::from_str(j).ok()) {
                    Some(m) => {
                        if tx.send(m).is_err() {
                            return;
                        }
                        wake();
                    }
                    None => log(&l, &line),
                }
            }
            wake(); // it ended
        });
        let l = log_to.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(err).lines().map_while(Result::ok) {
                log(&l, &line);
            }
        });
        Ok(Host { input: child.stdin.take(), child, messages, log: log_to })
    }

    pub fn ask(&mut self, what: serde_json::Value) {
        if let Some(i) = &mut self.input {
            let _ = writeln!(i, "{what}");
        }
    }
    pub fn next(&self) -> Option<Msg> {
        self.messages.try_recv().ok()
    }
    pub fn ended(&mut self) -> bool {
        !matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for Host {
    /// Closing its input asks it to finish; it gets a moment to save.
    fn drop(&mut self) {
        self.input = None;
        let until = Instant::now() + Duration::from_secs(5);
        while !self.ended() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(30));
        }
        if !self.ended() {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
        log(&self.log, "stopped");
    }
}
