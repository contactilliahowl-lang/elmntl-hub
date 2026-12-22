//! Small Windows jobs: opening things, start with Windows, who uses a port.

use std::path::{Path, PathBuf};
use std::process::Command;

const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
const RUN_NAME: &str = "ELMNTL Hub Server";

/// Windows' own programs by full path, so a file with the same name elsewhere is never run.
fn system_program(name: &str) -> PathBuf {
    let root = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into()));
    let p = root.join("System32").join(name);
    if p.is_file() { p } else { root.join(name) }
}

fn hidden(name: &str) -> Command {
    quiet(Command::new(system_program(name)))
}
/// Without a black console window.
pub fn quiet(mut c: Command) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

/// Windows' curl, secure addresses only, also after redirects.
pub fn curl() -> Command {
    let mut c = hidden("curl.exe");
    c.args(["-q", "-sSfL", "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "15", "-A", "elmntl-hub"]);
    c
}
/// Into `to`, or returned.
pub fn download(url: &str, to: Option<&Path>, max: u64) -> Result<Vec<u8>, String> {
    let mut c = curl();
    c.args(["--max-filesize", &max.to_string()]);
    match to {
        Some(p) => c.args(["--speed-limit", "1000", "--speed-time", "60", "-o"]).arg(p),
        None => c.args(["-m", "30"]),
    };
    let out = c.arg(url).output().map_err(|e| e.to_string())?;
    if out.status.success() { Ok(out.stdout) } else { Err(String::from_utf8_lossy(&out.stderr).trim().to_string()) }
}

pub fn open_folder(dir: &Path) {
    let _ = Command::new(system_program("explorer.exe")).arg(dir).spawn();
}
pub fn open_text(file: &Path) {
    let _ = Command::new(system_program("notepad.exe")).arg(file).spawn();
}
pub fn open_url(url: &str) {
    let _ = Command::new(system_program("rundll32.exe")).args(["url.dll,FileProtocolHandler", url]).spawn();
}

/// The Hub in a window of its own, if the default browser can do that (the Chrome family).
/// It is the same browser, so people stay signed in. Other browsers open it in a tab.
pub fn open_app(url: &str) {
    match default_browser().filter(|b| has_app_windows(b)) {
        Some(b) if Command::new(&b).arg(format!("--app={url}")).spawn().is_ok() => {}
        _ => open_url(url),
    }
}
fn has_app_windows(browser: &Path) -> bool {
    let name = browser.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    ["chrome.exe", "msedge.exe", "brave.exe", "vivaldi.exe"].contains(&name.as_str())
}
fn default_browser() -> Option<PathBuf> {
    let read = |key: &str, value: &[&str]| {
        let out = hidden("reg.exe").arg("query").arg(key).args(value).output().ok()?;
        String::from_utf8_lossy(&out.stdout).split_once("REG_SZ").map(|(_, v)| v.trim().to_string())
    };
    let id = read(r"HKCU\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice", &["/v", "ProgId"])?;
    let command = read(&format!(r"HKCR\{id}\shell\open\command"), &["/ve"])?;
    Some(program_in(&command)).filter(|p| p.is_file())
}
/// `"C:\a b\x.exe" --flag %1` is `C:\a b\x.exe`.
fn program_in(command: &str) -> PathBuf {
    match command.strip_prefix('"') {
        Some(rest) => rest.split('"').next(),
        None => command.split(' ').next(),
    }
    .unwrap_or_default()
    .into()
}

/// What Windows search finds: the Hub itself, and the server window.
const LINKS: [(&str, &str, &str); 2] =
    [("ELMNTL Hub.lnk", "--open", "Opens ELMNTL Hub"), ("ELMNTL Hub Server.lnk", "", "The server window of ELMNTL Hub")];

pub fn start_menu() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join(r"Microsoft\Windows\Start Menu\Programs"))
}
pub fn has_links(dir: &Path) -> bool {
    LINKS.iter().all(|l| dir.join(l.0).is_file())
}
pub fn make_links(dir: &Path, exe: &Path) -> Result<(), String> {
    for (name, args, about) in LINKS {
        // (Values go in as variables, so nothing in a path is read as a command.)
        let out = hidden(r"WindowsPowerShell\v1.0\powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command"])
            .arg(
                "$ErrorActionPreference='Stop'; $l=(New-Object -ComObject WScript.Shell).CreateShortcut($env:HUB_LINK); \
                 $l.TargetPath=$env:HUB_EXE; $l.Arguments=[string]$env:HUB_ARGS; $l.WorkingDirectory=$env:HUB_DIR; \
                 $l.IconLocation=$env:HUB_EXE+',0'; $l.Description=$env:HUB_ABOUT; $l.Save()",
            )
            .env("HUB_LINK", dir.join(name))
            .env("HUB_EXE", exe)
            .env("HUB_DIR", exe.parent().unwrap_or(dir))
            .env("HUB_ARGS", args)
            .env("HUB_ABOUT", about)
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
    }
    Ok(())
}
pub fn remove_links(dir: &Path) -> Result<(), String> {
    for (name, ..) in LINKS {
        match std::fs::remove_file(dir.join(name)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    Ok(())
}

/// Starts with Windows, and with this exe (not one in a folder it was moved from).
pub fn autostart() -> bool {
    let Ok(me) = std::env::current_exe() else { return false };
    let me = me.to_string_lossy().to_lowercase();
    hidden("reg.exe")
        .args(["query", RUN_KEY, "/v", RUN_NAME])
        .output()
        .is_ok_and(|o| o.status.success() && String::from_utf8_lossy(&o.stdout).to_lowercase().contains(&me))
}
pub fn set_autostart(on: bool) -> Result<(), String> {
    let mut c = hidden("reg.exe");
    if on {
        let me = std::env::current_exe().map_err(|e| e.to_string())?;
        c.args(["add", RUN_KEY, "/v", RUN_NAME, "/t", "REG_SZ", "/d", &format!("\"{}\" --tray", me.display()), "/f"]);
    } else {
        c.args(["delete", RUN_KEY, "/v", RUN_NAME, "/f"]);
    }
    let out = c.output().map_err(|e| e.to_string())?;
    if out.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&out.stderr).trim().to_string()) }
}

/// The program that listens on `port`.
pub fn port_owner(port: u16) -> Option<String> {
    let out = hidden("netstat.exe").args(["-ano", "-p", "TCP"]).output().ok()?;
    let pid = listening_pid(&String::from_utf8_lossy(&out.stdout), port)?;
    let out = hidden("tasklist.exe").args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"]).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    let name = text.trim().strip_prefix('"')?.split('"').next()?.to_string();
    (!name.is_empty()).then_some(name)
}

/// A listening line has port 0 on the other side (the state's name is translated by Windows).
fn listening_pid(netstat: &str, port: u16) -> Option<u32> {
    netstat.lines().find_map(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        let here = f.get(1)?.rsplit_once(':')?.1 == port.to_string();
        if f[0] != "TCP" || !here || !f.get(2)?.ends_with(":0") {
            return None;
        }
        f.last()?.parse().ok()
    })
}

#[test]
fn puts_the_hub_in_windows_search_and_takes_it_out() {
    let dir = std::env::temp_dir().join(format!("hub links' $x {}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let exe = std::env::current_exe().unwrap();
    assert!(!has_links(&dir));
    make_links(&dir, &exe).unwrap();
    assert!(has_links(&dir));
    let link = std::fs::read(dir.join(LINKS[0].0)).unwrap();
    let wide = |s: &str| s.encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<u8>>();
    let holds = |s: &str| link.windows(wide(s).len()).any(|w| w == wide(s));
    assert!(holds("--open") && holds(&exe.file_name().unwrap().to_string_lossy()));
    remove_links(&dir).unwrap();
    remove_links(&dir).unwrap();
    std::fs::remove_dir(&dir).unwrap(); // (fails if something is left)
}

#[test]
fn reads_the_browsers_command() {
    let b = program_in(r#""C:\a b\chrome.exe" --single-argument %1"#);
    assert_eq!(b, PathBuf::from(r"C:\a b\chrome.exe"));
    assert!(has_app_windows(&b) && !has_app_windows(&program_in(r"C:\f\firefox.exe -url %1")));
}

#[test]
fn finds_who_listens() {
    let t = "  TCP    127.0.0.1:4600   127.0.0.1:5   ESTABLISHED  7\n  TCP    0.0.0.0:4600   0.0.0.0:0   LISTENING  42\n";
    assert_eq!((listening_pid(t, 4600), listening_pid(t, 460)), (Some(42), None));
}
