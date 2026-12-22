//! Updates from GitHub Releases. The newest release has `update.json`: its version, size,
//! fingerprint and notes, signed with a key that only the studio's PC has. The new exe is
//! downloaded next to this one, checked, and takes its place; the panel then restarts.
//! The dev build doesn't update itself.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::{host, system};

const REPO: &str = "https://github.com/contactilliahowl-lang/elmntl-hub/releases";
const ASSET: &str = "ELMNTL-Hub-Server.exe";
const PUBLIC_KEY: &str = include_str!("../assets/update-key.pub");
const SIGN_DOMAIN: &str = "elmntl-hub-update-v1\n";
const CHECK_EVERY: Duration = Duration::from_secs(10 * 60);
const FIRST_CHECK: Duration = Duration::from_secs(4);
const MAX_SIZE: u64 = 300_000_000;

#[derive(Deserialize)]
struct Envelope {
    /// The JSON of a `Release`, exactly as signed.
    data: String,
    sig: String,
}
#[derive(Deserialize, Clone, PartialEq, Debug)]
pub struct Release {
    pub version: String,
    pub size: u64,
    pub sha256: String,
    pub notes: String,
}

pub enum State {
    Idle,
    Available(Release),
    Downloading(Release),
    /// In place: the panel has to restart.
    Installed,
}

enum Done {
    Checked(Result<Option<Release>, String>),
    Installed(Result<(), String>),
}

pub struct Updater {
    pub state: State,
    rx: Option<Receiver<Done>>,
    next_check: Instant,
    asked: bool,
}

/// What to tell the person, and whether it's a problem.
pub type Said = Option<(String, bool)>;

fn part_file() -> PathBuf {
    host::runtime_dir().join("update.part")
}
fn old_exe(exe: &Path) -> PathBuf {
    exe.with_extension("exe.old")
}

impl Updater {
    pub fn new() -> Updater {
        let _ = std::fs::remove_file(part_file());
        Updater { state: State::Idle, rx: None, next_check: Instant::now() + FIRST_CHECK, asked: false }
    }

    /// The new version runs: the one it replaced isn't needed any more.
    pub fn clean_up() {
        let _ = std::fs::remove_file(old_exe(&host::exe()));
    }

    pub fn checking(&self) -> bool {
        self.rx.is_some() && self.asked
    }

    pub fn check_now(&mut self) {
        self.asked = true;
        self.next_check = Instant::now();
    }

    /// The window opened: the button should name the newest version.
    pub fn check_soon(&mut self) {
        self.next_check = self.next_check.min(Instant::now());
    }

    pub fn install(&mut self, wake: impl Fn() + Send + 'static) {
        if self.rx.is_some() && !matches!(self.state, State::Available(_)) {
            return;
        }
        let State::Available(r) = &self.state else { return };
        let r = r.clone();
        self.state = State::Downloading(r.clone());
        let (tx, rx) = channel();
        std::thread::spawn(move || {
            let _ = tx.send(Done::Installed(install(&newest(r, check()), &part_file(), &host::exe())));
            wake();
        });
        self.rx = Some(rx);
    }

    /// 0 to 100 while downloading.
    pub fn percent(&self) -> Option<u64> {
        let State::Downloading(r) = &self.state else { return None };
        let got = part_file().metadata().map_or(0, |m| m.len());
        Some((got * 100 / r.size.max(1)).min(100))
    }

    pub fn tick(&mut self, wake: impl Fn() + Send + 'static) -> Said {
        if host::dev() {
            return None;
        }
        if self.rx.is_none() && matches!(self.state, State::Idle | State::Available(_)) && Instant::now() >= self.next_check {
            self.next_check = Instant::now() + CHECK_EVERY;
            let (tx, rx) = channel();
            std::thread::spawn(move || {
                let _ = tx.send(Done::Checked(check()));
                wake();
            });
            self.rx = Some(rx);
        }
        let done = self.rx.as_ref()?.try_recv().ok()?;
        self.rx = None;
        match done {
            Done::Checked(found) => {
                let asked = std::mem::take(&mut self.asked);
                match found {
                    Ok(Some(r)) => {
                        self.state = State::Available(r);
                        None
                    }
                    Ok(None) => asked.then(|| ("You have the newest version.".into(), false)),
                    Err(e) => {
                        host::note(&format!("update check: {e}"));
                        asked.then(|| ("Couldn't check for updates. Is the internet working?".into(), true))
                    }
                }
            }
            Done::Installed(Ok(())) => {
                self.state = State::Installed;
                None
            }
            Done::Installed(Err(e)) => {
                if let State::Downloading(r) = std::mem::replace(&mut self.state, State::Idle) {
                    self.state = State::Available(r); // the button comes back
                }
                host::note(&format!("update: {e}"));
                Some((format!("Update failed: {e}"), true))
            }
        }
    }
}

/// "1.2.3" only: it becomes part of an address.
fn numbers(v: &str) -> Option<[u32; 3]> {
    let p: Vec<u32> = v
        .split('.')
        .map(|p| (p.len() <= 5 && !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())).then(|| p.parse().ok()).flatten())
        .collect::<Option<_>>()?;
    p.try_into().ok()
}

fn hex<const N: usize>(s: &str) -> Option<[u8; N]> {
    let s = s.trim();
    if s.len() != N * 2 || !s.is_ascii() {
        return None;
    }
    let mut out = [0; N];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

/// The release in `update.json`, only if its signature is right.
fn read_release(json: &[u8], public_key: &str) -> Result<Release, String> {
    use ed25519_dalek::{Signature, VerifyingKey};
    let e: Envelope = serde_json::from_slice(json).map_err(|e| e.to_string())?;
    let key = hex(public_key).and_then(|k| VerifyingKey::from_bytes(&k).ok()).ok_or("bad key")?;
    let sig = Signature::from_bytes(&hex(&e.sig).ok_or("bad signature")?);
    key.verify_strict(format!("{SIGN_DOMAIN}{}", e.data).as_bytes(), &sig).map_err(|_| "the signature is wrong")?;
    let r: Release = serde_json::from_str(&e.data).map_err(|e| e.to_string())?;
    if numbers(&r.version).is_none() || r.size == 0 || r.size > MAX_SIZE {
        return Err("odd release".into());
    }
    Ok(r)
}

fn check() -> Result<Option<Release>, String> {
    let json = system::download(&format!("{REPO}/latest/download/update.json"), None, 200_000)?;
    let r = read_release(&json, PUBLIC_KEY)?;
    Ok((numbers(&r.version) > numbers(env!("CARGO_PKG_VERSION"))).then_some(r))
}

/// A newer version may have come out since `found` was. Every release is complete, so the ones between are skipped.
fn newest(found: Release, now: Result<Option<Release>, String>) -> Release {
    match now {
        Ok(Some(r)) if numbers(&r.version) > numbers(&found.version) => r,
        _ => found,
    }
}

fn fingerprint(file: &Path) -> std::io::Result<String> {
    let (mut f, mut h, mut buf) = (std::fs::File::open(file)?, Sha256::new(), vec![0; 1 << 16]);
    loop {
        match f.read(&mut buf)? {
            0 => return Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect()),
            n => h.update(&buf[..n]),
        }
    }
}

fn install(r: &Release, part: &Path, exe: &Path) -> Result<(), String> {
    let _ = std::fs::remove_file(part);
    system::download(&format!("{REPO}/download/v{}/{ASSET}", r.version), Some(part), r.size)?;
    let done = swap(r, part, exe);
    let _ = std::fs::remove_file(part);
    done
}

/// A running exe can't be overwritten on Windows, but it can be renamed.
fn swap(r: &Release, part: &Path, exe: &Path) -> Result<(), String> {
    if fingerprint(part).map_err(|e| e.to_string())? != r.sha256 {
        return Err("the download is damaged. Try again.".into());
    }
    let old = old_exe(exe);
    let _ = std::fs::remove_file(&old);
    std::fs::rename(exe, &old).map_err(|e| format!("can't replace the program: {e}"))?;
    std::fs::rename(part, exe).map_err(|e| {
        let _ = std::fs::rename(&old, exe); // put it back
        format!("can't write the new program: {e}")
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn to_hex(b: &[u8]) -> String {
        b.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn only_signed_releases_are_taken() {
        let key = SigningKey::from_bytes(&[7; 32]);
        let public = to_hex(key.verifying_key().as_bytes());
        let signed = |data: &str| {
            let sig = to_hex(&key.sign(format!("{SIGN_DOMAIN}{data}").as_bytes()).to_bytes());
            serde_json::json!({ "data": data, "sig": sig }).to_string()
        };
        let good = signed(r#"{"version":"1.10.0","size":5,"sha256":"aa","notes":"n"}"#);
        assert_eq!(read_release(good.as_bytes(), &public).unwrap().version, "1.10.0");
        assert!(read_release(good.replace("1.10.0", "1.11.0").as_bytes(), &public).is_err(), "changed after signing");
        assert!(read_release(good.as_bytes(), PUBLIC_KEY).is_err(), "someone else's key");
        let odd = signed(r#"{"version":"1.0.0/../x","size":5,"sha256":"aa","notes":"n"}"#);
        assert!(read_release(odd.as_bytes(), &public).is_err());
        assert!(numbers("1.10.0") > numbers("1.9.9"));
        assert_eq!(numbers("1.2"), None);
    }

    fn release(version: &str) -> Release {
        Release { version: version.into(), size: 3, sha256: "0".repeat(64), notes: String::new() }
    }

    #[test]
    fn an_update_skips_the_versions_between() {
        let pick = |now| newest(release("1.4.0"), now).version;
        assert_eq!(pick(Ok(Some(release("1.10.0")))), "1.10.0");
        assert_eq!(pick(Ok(Some(release("1.3.0")))), "1.4.0", "GitHub can be a little behind");
        assert_eq!(pick(Ok(None)), "1.4.0");
        assert_eq!(pick(Err("offline".into())), "1.4.0");
    }

    /// Downloads the real newest release: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn from_an_old_version_straight_to_the_newest() {
        let dir = std::env::temp_dir().join(format!("hub-real-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (exe, part) = (dir.join("a.exe"), dir.join("p"));
        std::fs::write(&exe, "old").unwrap();
        let json = system::download(&format!("{REPO}/latest/download/update.json"), None, 200_000).unwrap();
        let latest = read_release(&json, PUBLIC_KEY).unwrap();
        let r = newest(release("1.3.0"), Ok(Some(latest.clone())));
        install(&r, &part, &exe).unwrap();
        println!("1.3.0 -> {}", r.version);
        assert_eq!(fingerprint(&exe).unwrap(), latest.sha256);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_damaged_download_changes_nothing() {
        let dir = std::env::temp_dir().join(format!("hub-swap-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (exe, part) = (dir.join("a.exe"), dir.join("p"));
        std::fs::write(&exe, "old").unwrap();
        std::fs::write(&part, "new").unwrap();
        let mut r = release("1.0.0");
        assert!(swap(&r, &part, &exe).is_err());
        assert_eq!(std::fs::read_to_string(&exe).unwrap(), "old");
        r.sha256 = fingerprint(&part).unwrap();
        swap(&r, &part, &exe).unwrap();
        assert_eq!(std::fs::read_to_string(&exe).unwrap(), "new");
        assert_eq!(std::fs::read_to_string(old_exe(&exe)).unwrap(), "old");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
