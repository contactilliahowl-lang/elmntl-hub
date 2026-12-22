//! The address that works from anywhere: Tailscale Funnel gives this PC a secure web address
//! and passes visitors on to the web app. Teammates install nothing, and no router port is
//! opened. A thread sets it up, then keeps looking whether it still works.

use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::{host, system};

pub const DOWNLOAD_PAGE: &str = "https://tailscale.com/download/windows";
/// The first part of the address, if it's still free in the person's Tailscale network.
const NAME: &str = "elmntl-hub";

#[derive(Clone, PartialEq, Debug)]
pub enum State {
    Off,
    Working,
    /// Tailscale isn't installed.
    NoApp,
    /// Installed, but not signed in or switched off.
    SignedOut,
    /// Tailscale asks once whether public addresses are fine: the page to say yes on.
    Allow(String),
    /// The address, and whether it opened from the internet at the last look.
    On(String, bool),
    Failed(String),
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Status {
    backend_state: String,
    #[serde(rename = "Self")]
    me: Option<Me>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "PascalCase", default)]
struct Me {
    #[serde(rename = "DNSName")]
    dns_name: String,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "PascalCase", default)]
struct Served {
    web: HashMap<String, Site>,
    allow_funnel: HashMap<String, bool>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "PascalCase", default)]
struct Site {
    handlers: HashMap<String, Handler>,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "PascalCase", default)]
struct Handler {
    proxy: String,
}

pub struct Reach {
    state: Arc<Mutex<State>>,
    stop: Arc<AtomicBool>,
}

impl Reach {
    pub fn off() -> Reach {
        Reach { state: Arc::new(Mutex::new(State::Off)), stop: Arc::default() }
    }

    pub fn start(port: u16, wake: impl Fn() + Send + 'static) -> Reach {
        let r = Reach { state: Arc::new(Mutex::new(State::Working)), stop: Arc::default() };
        let (state, stop) = (r.state.clone(), r.stop.clone());
        std::thread::spawn(move || {
            let stopped = || stop.load(Ordering::Relaxed);
            let show = |s: State| {
                if stopped() {
                    return;
                }
                let mut now = state.lock().unwrap();
                if *now != s {
                    host::note(&format!("address from anywhere: {s:?}"));
                    *now = s;
                    drop(now);
                    wake();
                }
            };
            let mut named = false;
            while !stopped() {
                let s = look(find(), port, &mut named, &show, &stopped).unwrap_or_else(State::Failed);
                let wait = match &s {
                    State::On(_, true) => 120,
                    State::On(_, false) | State::Failed(_) => 15,
                    _ => 3,
                };
                show(s);
                let until = Instant::now() + Duration::from_secs(wait);
                while !stopped() && Instant::now() < until {
                    std::thread::sleep(Duration::from_millis(250));
                }
            }
        });
        r
    }

    pub fn state(&self) -> State {
        self.state.lock().unwrap().clone()
    }
    pub fn address(&self) -> Option<String> {
        match self.state() {
            State::On(a, _) => Some(a),
            _ => None,
        }
    }
}

impl Drop for Reach {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

fn find() -> Option<PathBuf> {
    let base = std::env::var_os("ProgramFiles").unwrap_or_else(|| r"C:\Program Files".into());
    Some(PathBuf::from(base).join("Tailscale").join("tailscale.exe")).filter(|p| p.is_file())
}
/// The app with the sign-in window.
pub fn open_app() {
    if let Some(p) = find() {
        let _ = Command::new(p.with_file_name("tailscale-ipn.exe")).spawn();
    }
}

fn run(tool: &PathBuf, args: &[&str]) -> Result<Vec<u8>, String> {
    let out = system::quiet(Command::new(tool)).args(args).output().map_err(|e| e.to_string())?;
    if out.status.success() { Ok(out.stdout) } else { Err(last_line(&String::from_utf8_lossy(&out.stderr))) }
}
fn last_line(s: &str) -> String {
    let l = s.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("no answer").trim();
    format!("Tailscale says: {}", l.chars().take(160).collect::<String>())
}

/// Only names Tailscale gives out: this is shown, opened and copied.
fn web_name(dns: &str) -> Option<String> {
    let n = dns.trim_end_matches('.').to_lowercase();
    let ok = n.len() < 200 && n.ends_with(".ts.net") && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-');
    ok.then_some(n)
}

enum Use {
    Free,
    Ours { public: bool },
    Other,
}
fn used_for(s: &Served, name: &str, port: u16) -> Use {
    let at = format!("{name}:443");
    match s.web.get(&at) {
        None => Use::Free,
        Some(site) if site.handlers.len() == 1 && site.handlers.get("/").is_some_and(|h| h.proxy == target(port)) => {
            Use::Ours { public: s.allow_funnel.get(&at) == Some(&true) }
        }
        Some(_) => Use::Other,
    }
}
fn target(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}
fn served(tool: &PathBuf) -> Result<Served, String> {
    let json = run(tool, &["funnel", "status", "--json"])?;
    Ok(serde_json::from_slice::<Option<Served>>(&json).map_err(|e| e.to_string())?.unwrap_or_default())
}

fn look(
    tool: Option<PathBuf>,
    port: u16,
    named: &mut bool,
    show: &dyn Fn(State),
    stopped: &dyn Fn() -> bool,
) -> Result<State, String> {
    let Some(tool) = tool else { return Ok(State::NoApp) };
    // (Signed out, some versions also answer with an error code.)
    let out = system::quiet(Command::new(&tool)).args(["status", "--json"]).output().map_err(|e| e.to_string())?;
    let status: Status = serde_json::from_slice(&out.stdout).map_err(|_| last_line(&String::from_utf8_lossy(&out.stderr)))?;
    match status.backend_state.as_str() {
        "Running" => {}
        "Starting" => return Ok(State::Working),
        _ => return Ok(State::SignedOut),
    }
    let Some(name) = status.me.and_then(|m| web_name(&m.dns_name)) else { return Ok(State::Working) };
    match used_for(&served(&tool)?, &name, port) {
        Use::Ours { public: true } => return Ok(State::On(format!("https://{name}"), opens(&name))),
        Use::Other => return Err("Tailscale on this PC already uses its web address for something else.".into()),
        Use::Free if !*named && !name.starts_with(NAME) => {
            *named = true; // (once: whatever name it ends up with is fine)
            run(&tool, &["set", &format!("--hostname={NAME}")])?;
            return Ok(State::Working);
        }
        _ => {}
    }
    turn_on(&tool, port, show, stopped)?;
    Ok(State::Working)
}

/// If the person hasn't allowed public addresses yet, Tailscale prints a page to do that on
/// and waits for it.
fn turn_on(tool: &PathBuf, port: u16, show: &dyn Fn(State), stopped: &dyn Fn() -> bool) -> Result<(), String> {
    let mut child = system::quiet(Command::new(tool))
        .args(["funnel", "--bg", "--yes", "--https=443", &target(port)])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let link = Arc::new(Mutex::new(None));
    let said = Arc::new(Mutex::new(String::new()));
    let (out, err) = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
    let l = link.clone();
    let readers = [
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if let Some(w) = line.split_whitespace().find(|w| w.starts_with("https://login.tailscale.com/")) {
                    *l.lock().unwrap() = Some(w.to_string());
                }
            }
        }),
        std::thread::spawn({
            let said = said.clone();
            move || {
                for line in BufReader::new(err).lines().map_while(Result::ok) {
                    *said.lock().unwrap() += &format!("{line}\n");
                }
            }
        }),
    ];
    let ended = loop {
        if let Some(u) = link.lock().unwrap().take() {
            show(State::Allow(u));
        }
        match child.try_wait() {
            Ok(None) if !stopped() => std::thread::sleep(Duration::from_millis(200)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Ok(());
            }
            Ok(Some(s)) => break s,
            Err(e) => return Err(e.to_string()),
        }
    };
    for r in readers {
        let _ = r.join();
    }
    if !ended.success() {
        return Err(last_line(&said.lock().unwrap()));
    }
    // It may print the page and leave: keep showing it until the next look.
    if let Some(u) = link.lock().unwrap().take() {
        show(State::Allow(u));
        let until = Instant::now() + Duration::from_secs(20);
        while !stopped() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(200));
        }
    }
    Ok(())
}

/// Stops the public address, if it's ours.
pub fn turn_off(port: u16) {
    std::thread::spawn(move || {
        if let Some(tool) = find() {
            let _ = take_down(&tool, port).inspect_err(|e| host::note(&format!("address from anywhere: {e}")));
        }
    });
}
fn take_down(tool: &PathBuf, port: u16) -> Result<(), String> {
    let s = served(tool)?;
    let ours = s.web.keys().filter_map(|k| k.strip_suffix(":443")).any(|n| matches!(used_for(&s, n, port), Use::Ours { .. }));
    if ours { run(tool, &["funnel", "--https=443", "off"]).map(drop) } else { Ok(()) }
}

/// Does it open from the internet? Inside, Tailscale answers for its own names, so the name is
/// looked up at Cloudflare: the visit then goes out and comes back the way a teammate's does.
fn opens(name: &str) -> bool {
    system::curl()
        .args(["-m", "20", "--max-filesize", "10000", "--doh-url", "https://cloudflare-dns.com/dns-query"])
        .arg(format!("https://{name}/api/me"))
        .output()
        .is_ok_and(|o| o.status.success() && String::from_utf8_lossy(&o.stdout).contains("needs_setup"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A stand-in for tailscale.exe: a script that answers from files in its folder.
    fn stand_in() -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("hub-reach-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let tool = dir.join("ts.cmd");
        std::fs::write(
            &tool,
            "@echo off\r\ncd /d \"%~dp0\"\r\necho %* >> calls.txt\r\n\
             if \"%~1\"==\"status\" type status.json & exit /b 0\r\n\
             if \"%~1\"==\"set\" exit /b 0\r\n\
             if \"%~2\"==\"status\" type served.json & exit /b 0\r\n\
             if exist ask.txt type ask.txt & del ask.txt & exit /b 0\r\n\
             if exist fail.txt type fail.txt 1>&2 & exit /b 1\r\n\
             copy /y on.json served.json >nul\r\n",
        )
        .unwrap();
        (dir, tool)
    }

    #[test]
    fn goes_through_every_step() {
        let (dir, tool) = stand_in();
        let put = |name: &str, s: &str| std::fs::write(dir.join(name), s).unwrap();
        let calls = || std::fs::read_to_string(dir.join("calls.txt")).unwrap().replace('"', ""); // (Windows quotes some)
        let shown = Mutex::new(Vec::new());
        let stop = AtomicBool::new(false);
        let mut named = false;
        let mut go = |tool: Option<PathBuf>| {
            let show = |s: State| {
                stop.store(matches!(s, State::Allow(_)), Ordering::Relaxed); // (don't wait 20 s here)
                shown.lock().unwrap().push(s);
            };
            let r = look(tool, 4600, &mut named, &show, &|| stop.load(Ordering::Relaxed));
            stop.store(false, Ordering::Relaxed);
            r
        };
        let some = || Some(tool.clone());
        assert_eq!(go(None), Ok(State::NoApp));
        put("status.json", r#"{"BackendState":"NeedsLogin","Self":null}"#);
        assert_eq!(go(some()), Ok(State::SignedOut));

        put("status.json", r#"{"BackendState":"Running","Self":{"DNSName":"my-pc.tail1.ts.net."}}"#);
        put("served.json", "{}");
        assert_eq!(go(some()), Ok(State::Working)); // asks for the nicer name first
        assert!(calls().contains("set --hostname=elmntl-hub"));

        put("status.json", r#"{"BackendState":"Running","Self":{"DNSName":"elmntl-hub.tail1.ts.net."}}"#);
        put("ask.txt", "Funnel is not enabled on your tailnet.\r\nTo enable, visit:\r\n\r\n         https://login.tailscale.com/f/funnel?node=abc\r\n");
        put("on.json", r#"{"TCP":{"443":{"HTTPS":true}},"Web":{"elmntl-hub.tail1.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:4600"}}}},"AllowFunnel":{"elmntl-hub.tail1.ts.net:443":true}}"#);
        assert_eq!(go(some()), Ok(State::Working));
        assert_eq!(shown.lock().unwrap().last(), Some(&State::Allow("https://login.tailscale.com/f/funnel?node=abc".into())));

        put("fail.txt", "error: not today\r\n");
        assert_eq!(go(some()), Err("Tailscale says: error: not today".into()));
        std::fs::remove_file(dir.join("fail.txt")).unwrap();
        assert_eq!(go(some()), Ok(State::Working)); // turned on ...
        let s = served(&tool).unwrap();
        assert!(matches!(used_for(&s, "elmntl-hub.tail1.ts.net", 4600), Use::Ours { public: true })); // ... and seen
        assert!(matches!(used_for(&s, "elmntl-hub.tail1.ts.net", 3000), Use::Other));

        take_down(&tool, 3000).unwrap(); // someone else's: left alone
        assert!(!calls().contains("off"));
        take_down(&tool, 4600).unwrap();
        assert!(calls().contains("funnel --https=443 off"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_tailscale_names() {
        assert_eq!(web_name("Elmntl-Hub.tail1.ts.net."), Some("elmntl-hub.tail1.ts.net".into()));
        for bad in ["", "evil.com", "a b.ts.net", "a\".ts.net"] {
            assert_eq!(web_name(bad), None);
        }
    }
}
