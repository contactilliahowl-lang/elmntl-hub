//! ELMNTL Hub Server: keeps the Hub web app online, with a small window and an icon by the
//! clock. Closing the window leaves it running. One per folder: it holds runtime\panel.lock,
//! and starting it again shows the window of the one that runs (the file runtime\show).
//! `--open` opens the Hub itself, and starts the server first if needed ("ELMNTL Hub" in Windows search).
//! `--tray` starts without the window (used by "Start with Windows"). `--quit` and `--update`
//! tell the one that runs to stop, or to install the update it found.
#![windows_subsystem = "windows"]

mod host;
mod look;
mod reach;
mod system;
mod update;
mod view;

use std::fs::File;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use egui::{Align, Layout, ScrollArea, Vec2};
use serde_json::json;
use tray_icon::menu::{Menu, MenuEvent, MenuId, MenuItem};
use tray_icon::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use winit::application::ApplicationHandler;
use winit::event::WindowEvent;
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop, EventLoopProxy};
use winit::window::WindowId;

use host::{Config, Host, Member, Msg, Status};
use look::*;
use reach::Reach;
use update::Updater;
use view::{TICK, View};

const TITLE: &str = "ELMNTL Hub Server";
const SIGNALS: [&str; 4] = ["show", "quit", "update", "open"];
const RETRY: Duration = Duration::from_secs(5);

enum Ev {
    Wake,
    Show,
    Menu(MenuEvent),
}

enum Run {
    Starting(Host),
    Up(Host),
    /// Can't run right now (why); tries again by itself.
    Down(String),
}

enum Confirm {
    Remove(Member),
    Team,
    Anywhere,
    Quit(usize),
    Update(usize),
}

struct App {
    proxy: EventLoopProxy<Ev>,
    cfg: Config,
    run: Run,
    retry_at: Instant,
    asked_at: Instant,
    status: Status,
    /// The web app has told how it is.
    known: bool,
    /// Open the Hub as soon as it runs.
    open: bool,
    /// What the last action said, and whether it's a problem.
    notice: Option<(String, bool, Instant)>,
    view: Option<View>,
    show: bool,
    quit: bool,
    tray: Option<TrayIcon>,
    tip: String,
    menu: [Option<MenuId>; 3],
    autostart: bool,
    /// Putting the Hub in Windows search takes a second, so it's done on the side.
    linking: Option<Receiver<Result<(), String>>>,
    confirm: Option<Confirm>,
    copied: Option<Instant>,
    backups_open: bool,
    updater: Updater,
    reach: Reach,
    /// The public address the web app was told.
    told: Option<String>,
    restart: bool,
    /// After an update the window comes back if it was open.
    show_after: bool,
}

fn title() -> &'static str {
    if host::dev() { "ELMNTL Hub DEV" } else { TITLE }
}

/// Ok(None): this folder's server is already running.
fn lock() -> std::io::Result<Option<File>> {
    std::fs::create_dir_all(host::runtime_dir())?;
    let f = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(host::runtime_dir().join("panel.lock"))?;
    Ok(f.try_lock().ok().map(|()| f))
}

fn main() {
    let arg = |name: &str| std::env::args().any(|a| a == name);
    let (tray_only, open) = (arg("--tray"), arg("--open"));
    let _ = host::exe();
    let signal = |name: &str| host::runtime_dir().join(name);
    // (A folder that can't be written to is explained in the window.)
    let held = lock();
    if let Ok(None) = held {
        // Opened from here, because Windows puts a window in front only for the program someone just started.
        let port = Config::load().port;
        if open && std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(500)).is_ok() {
            system::open_app(&format!("http://localhost:{port}/"));
            return;
        }
        let name = if arg("--quit") { "quit" } else if arg("--update") { "update" } else if open { "open" } else { "show" };
        if !tray_only {
            let _ = std::fs::write(signal(name), b"");
        }
        return;
    }
    if arg("--quit") {
        return;
    }
    for name in SIGNALS {
        let _ = std::fs::remove_file(signal(name));
    }
    let event_loop = EventLoop::<Ev>::with_user_event().build().expect("no event loop");
    let mut app = App {
        proxy: event_loop.create_proxy(),
        cfg: Config::load(),
        run: Run::Down("Starting...".into()),
        retry_at: Instant::now(),
        asked_at: Instant::now(),
        status: Status::default(),
        known: false,
        open,
        notice: None,
        view: None,
        show: !tray_only && !open,
        quit: false,
        tray: None,
        tip: String::new(),
        menu: [None, None, None],
        autostart: system::autostart(),
        linking: None,
        confirm: None,
        copied: None,
        backups_open: false,
        updater: Updater::new(),
        reach: Reach::off(),
        told: None,
        restart: false,
        show_after: false,
    };
    app.set_reach();
    app.keep_links();
    event_loop.run_app(&mut app).expect("event loop error");
    let again = app.restart.then(|| app.show_after);
    drop(app); // stops the web app ...
    drop(held); // ... then another may start
    if let Some(window) = again {
        let _ = std::process::Command::new(host::exe()).args((!window).then_some("--tray")).current_dir(host::home()).spawn();
    }
}

impl App {
    fn start(&mut self) {
        self.retry_at = Instant::now() + RETRY;
        let p = self.proxy.clone();
        let started = Host::start(&self.cfg, move || {
            let _ = p.send_event(Ev::Wake);
        });
        self.run = match started {
            Ok(h) => Run::Starting(h),
            Err(why) => Run::Down(why),
        };
    }

    fn waker(&self) -> impl Fn() + Send + 'static {
        let p = self.proxy.clone();
        move || {
            let _ = p.send_event(Ev::Wake);
        }
    }

    fn set_reach(&mut self) {
        let on = self.cfg.anywhere && !host::dev();
        self.reach = if on { Reach::start(self.cfg.port, self.waker()) } else { Reach::off() };
    }

    fn set_anywhere(&mut self, on: bool) {
        self.cfg.anywhere = on;
        if let Err(e) = self.cfg.save() {
            self.say(format!("Couldn't save the setting: {e}"), true);
        }
        self.set_reach();
        if !on {
            reach::turn_off(self.cfg.port);
        }
    }

    /// The first time, and when the exe was moved. Not if someone switched it off.
    fn keep_links(&mut self) {
        let me = host::exe().to_string_lossy().into_owned();
        let done = match &self.cfg.search {
            Some(p) => p.is_empty() || *p == me && system::start_menu().is_none_or(|d| system::has_links(&d)),
            None => false,
        };
        if !host::dev() && !done {
            self.set_links(true);
        }
    }

    fn set_links(&mut self, on: bool) {
        let Some(dir) = system::start_menu() else { return };
        self.cfg.search = Some(if on { host::exe().to_string_lossy().into_owned() } else { String::new() });
        if let Err(e) = self.cfg.save() {
            self.say(format!("Couldn't save the setting: {e}"), true);
        }
        let (tell, wake, (send, answer)) = (host::exe(), self.waker(), channel());
        self.linking = Some(answer);
        std::thread::spawn(move || {
            let _ = send.send(if on { system::make_links(&dir, &tell) } else { system::remove_links(&dir) });
            wake();
        });
    }

    fn ask_update(&mut self) {
        match self.online() {
            0 => self.updater.install(self.waker()),
            n => self.confirm = Some(Confirm::Update(n)),
        }
    }

    fn ask(&mut self, what: serde_json::Value) {
        if let Run::Up(h) = &mut self.run {
            h.ask(what);
        }
    }

    fn say(&mut self, what: impl Into<String>, problem: bool) {
        self.notice = Some((what.into(), problem, Instant::now()));
    }

    fn tick(&mut self) {
        if std::fs::remove_file(host::runtime_dir().join("show")).is_ok() {
            self.show = true;
        }
        if std::fs::remove_file(host::runtime_dir().join("open")).is_ok() {
            self.open = true;
        }
        if let Some(done) = self.linking.as_ref().and_then(|l| l.try_recv().ok()) {
            self.linking = None;
            if let Err(e) = done {
                self.say(format!("Couldn't change Windows search: {e}"), true);
            }
        }
        if std::fs::remove_file(host::runtime_dir().join("quit")).is_ok() {
            self.quit = true;
        }
        if std::fs::remove_file(host::runtime_dir().join("update")).is_ok() {
            self.updater.install(self.waker());
        }
        if let Some((what, problem)) = self.updater.tick(self.waker()) {
            self.say(what, problem);
        }
        if matches!(self.updater.state, update::State::Installed) && !self.quit {
            (self.quit, self.restart, self.show_after) = (true, true, self.view.is_some());
        }
        if matches!(self.run, Run::Up(_)) && self.told != self.reach.address() {
            self.told = self.reach.address();
            self.ask(json!({ "do": "public", "url": self.told }));
        }
        if matches!(self.run, Run::Down(_)) && Instant::now() >= self.retry_at {
            self.start();
        }
        let mut down = None;
        while down.is_none() {
            let msg = match &self.run {
                Run::Starting(h) | Run::Up(h) => h.next(),
                Run::Down(_) => None,
            };
            match msg {
                Some(Msg::Ready(_)) => {
                    self.run = match std::mem::replace(&mut self.run, Run::Down(String::new())) {
                        Run::Starting(h) => Run::Up(h),
                        other => other,
                    };
                    self.told = None;
                    Updater::clean_up();
                    self.ask(json!({ "do": "status" }));
                }
                Some(Msg::Status(s)) => (self.status, self.known) = (s, true),
                Some(Msg::Notice(n)) => self.say(n, false),
                Some(Msg::Error(e)) => self.say(e, true),
                Some(Msg::Fatal(e)) => {
                    let port = self.cfg.port;
                    let by = system::port_owner(port).unwrap_or_else(|| "another program".into());
                    down = Some(match e.as_str() {
                        "EADDRINUSE" => format!("Port {port} is used by {by}. Close it and the server starts by itself."),
                        _ => format!("Couldn't start: {e}"),
                    });
                }
                None => break,
            }
        }
        if down.is_none()
            && let Run::Starting(h) | Run::Up(h) = &mut self.run
            && h.ended()
        {
            down = Some("The web app stopped. It starts again by itself; the log says why.".into());
        }
        if let Some(why) = down {
            self.run = Run::Down(why);
            self.retry_at = Instant::now() + RETRY;
        }
        if self.open {
            match &self.run {
                Run::Up(_) if self.known => {
                    system::open_app(&self.local_url());
                    self.open = false;
                }
                Run::Down(_) => (self.show, self.open) = (true, false), // the window says why
                _ => {}
            }
        }
        if self.asked_at.elapsed() >= TICK {
            self.asked_at = Instant::now();
            self.ask(json!({ "do": "status" }));
        }
        if self.notice.as_ref().is_some_and(|n| n.2.elapsed() > Duration::from_secs(if n.1 { 12 } else { 4 })) {
            self.notice = None;
        }
        let tip = match &self.run {
            Run::Up(_) => format!("{}: {} online", title(), self.online()),
            _ => format!("{}: not running", title()),
        };
        if tip != self.tip {
            if let Some(t) = &self.tray {
                let _ = t.set_tooltip(Some(&tip));
            }
            self.tip = tip;
        }
    }

    fn online(&self) -> usize {
        self.status.members.iter().filter(|m| m.online).count()
    }

    fn local_url(&self) -> String {
        let setup = self.status.setup.as_ref().map(|c| format!("#/setup/{c}")).unwrap_or_default();
        format!("http://localhost:{}/{setup}", self.cfg.port)
    }

    fn ask_quit(&mut self) {
        match self.online() {
            n if n > 0 && matches!(self.run, Run::Up(_)) => {
                self.confirm = Some(Confirm::Quit(n));
                self.show = true;
            }
            _ => self.quit = true,
        }
    }

    fn set_team(&mut self, on: bool) {
        self.cfg.team = on;
        if let Err(e) = self.cfg.save() {
            self.say(format!("Couldn't save the setting: {e}"), true);
        }
        self.run = Run::Down("Restarting...".into()); // (stops the old one first)
        self.start();
    }

    fn make_tray(&mut self) {
        let menu = Menu::new();
        let items = ["Open Hub", "Server window", "Quit server"].map(|t| MenuItem::new(t, true, None));
        for (i, item) in items.iter().enumerate() {
            let _ = menu.append(item);
            self.menu[i] = Some(item.id().clone());
        }
        let icon = image::load_from_memory(include_bytes!("../assets/icon-32.png"))
            .ok()
            .and_then(|i| tray_icon::Icon::from_rgba(i.to_rgba8().into_raw(), 32, 32).ok());
        let mut b = TrayIconBuilder::new().with_tooltip(title()).with_menu(Box::new(menu)).with_menu_on_left_click(false);
        if let Some(i) = icon {
            b = b.with_icon(i);
        }
        match b.build() {
            Ok(t) => self.tray = Some(t),
            Err(_) => self.show = true, // or there'd be no way to reach it
        }
        let p = self.proxy.clone();
        MenuEvent::set_event_handler(Some(Arc::new(move |e| {
            let _ = p.send_event(Ev::Menu(e));
        })));
        let p = self.proxy.clone();
        TrayIconEvent::set_event_handler(Some(move |e| {
            if matches!(e, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) {
                let _ = p.send_event(Ev::Show);
            }
        }));
    }

    // ---------------------------------------------------------------- the window

    fn draw(&mut self, ui: &mut egui::Ui) {
        let frame = egui::Frame::NONE.fill(BG).inner_margin(egui::Margin::same(24));
        egui::CentralPanel::default().frame(frame).show(ui, |ui| {
            ui.spacing_mut().item_spacing = Vec2::new(8.0, 10.0);
            self.draw_main(ui);
        });
        let ctx = ui.ctx().clone();
        self.draw_confirm(&ctx);
    }

    fn draw_main(&mut self, ui: &mut egui::Ui) {
        let up = matches!(self.run, Run::Up(_));
        let new = up && self.status.setup.is_some();
        ui.horizontal(|ui| {
            let (color, title) = match (&self.run, self.cfg.team || self.reach.address().is_some()) {
                (Run::Up(_), true) => (LILAC, "Online for your team"),
                (Run::Up(_), false) => (LILAC, "Running on this PC only"),
                (Run::Starting(_), _) => (GREY, "Starting..."),
                (Run::Down(_), _) => (WARN, "Not running"),
            };
            dot(ui, 5.0, color);
            ui.label(text(title, 17.0, WHITE));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if up && main_button(ui, if new { "Create owner account" } else { "Open Hub" }).clicked() {
                    system::open_url(&self.local_url());
                }
            });
        });
        if let Run::Down(why) = &self.run {
            ui.label(text(why.as_str(), 13.0, WARN));
        }

        ui.add_space(4.0);
        let lan = self.status.addresses.first().filter(|_| self.cfg.team);
        let public = self.reach.address();
        let address = public.clone().unwrap_or_else(|| format!("http://{}:{}", lan.map_or("localhost", String::as_str), self.cfg.port));
        let label = match (self.cfg.team, lan) {
            _ if public.is_some() => "Team address (works from anywhere)",
            (true, Some(_)) => "Team address (for people on the same network)",
            (true, None) if up => "This PC isn't on a network right now. Address on this PC",
            _ => "Address on this PC",
        };
        ui.label(text(label, 13.0, GREY));
        ui.horizontal(|ui| {
            ui.set_min_height(28.0);
            ui.add(egui::Label::new(text(address.as_str(), 15.0, WHITE)).selectable(true));
            let just = self.copied.is_some_and(|t| t.elapsed() < Duration::from_secs(2));
            if button(ui, if just { "Copied" } else { "Copy" }).clicked() {
                ui.ctx().copy_text(address.clone());
                self.copied = Some(Instant::now());
            }
            if public.is_none() && self.cfg.team && self.status.addresses.len() > 1 {
                let others: Vec<_> = self.status.addresses[1..].iter().map(|a| format!("http://{a}:{}", self.cfg.port)).collect();
                ui.label(text(format!("+{} more", others.len()), 13.0, GREY))
                    .on_hover_text(format!("If that one doesn't open for someone, try:\n{}", others.join("\n")));
            }
        });
        let mut team = self.cfg.team;
        if ui.checkbox(&mut team, text("Let the team connect from the same network", 14.0, WHITE)).changed() {
            if team { self.confirm = Some(Confirm::Team) } else { self.set_team(false) }
        }

        if !host::dev() {
            let mut anywhere = self.cfg.anywhere;
            if ui.checkbox(&mut anywhere, text("Let the team connect from anywhere (secure address)", 14.0, WHITE)).changed() {
                if anywhere { self.confirm = Some(Confirm::Anywhere) } else { self.set_anywhere(false) }
            }
            self.draw_reach(ui);
        }

        ui.add_space(6.0);
        ui.horizontal(|ui| {
            if tab(ui, &format!("Members ({} online)", self.online()), !self.backups_open).clicked() {
                self.backups_open = false;
            }
            if tab(ui, &format!("Backups ({})", self.status.backups.len()), self.backups_open).clicked() {
                self.backups_open = true;
            }
        });
        let height = (ui.available_height() - 104.0).max(60.0);
        let area = |name| ScrollArea::vertical().id_salt(name).max_height(height).min_scrolled_height(height).auto_shrink([false, false]);
        if self.backups_open {
            area("backups").show(ui, |ui| {
                if up && button(ui, "Back up now").clicked() {
                    self.ask(json!({ "do": "backup" }));
                }
                for b in &self.status.backups {
                    ui.horizontal(|ui| {
                        ui.set_min_height(26.0);
                        ui.label(text(b.name.as_str(), 14.0, WHITE));
                        ui.label(text(size_text(b.bytes), 13.0, GREY));
                    });
                }
            });
        } else {
            area("members").show(ui, |ui| {
                if new {
                    ui.label(text("Nobody yet. Create the owner account first, then add people in Hub, in Settings under Team.", 14.0, WHITE));
                }
                for m in self.status.members.clone() {
                    self.draw_member(ui, &m, up);
                }
            });
        }

        ui.with_layout(Layout::bottom_up(Align::Min), |ui| {
            ui.spacing_mut().item_spacing.y = 12.0;
            // Messages take this line's place, so nothing above moves under the mouse.
            let (line, color) = match &self.notice {
                Some((n, problem, _)) => (n.as_str(), if *problem { WARN } else { LILAC }),
                None => ("Closing this window keeps the server running: its icon is by the clock.", GREY),
            };
            ui.add(egui::Label::new(text(line, 13.0, color)).truncate());
            ui.horizontal(|ui| {
                if button(ui, "Open data folder").clicked() {
                    system::open_folder(&host::data_dir());
                }
                if button(ui, "Log").clicked() {
                    system::open_text(&host::log_file());
                }
                if button(ui, "Quit server").clicked() {
                    self.ask_quit();
                }
            });
            ui.horizontal(|ui| {
                ui.set_min_height(28.0);
                let mut on = self.autostart;
                if host::dev() {
                    ui.label(text("Dev build: a copy of your studio, only for trying things.", 13.0, WARN));
                } else if ui.checkbox(&mut on, text("Start with Windows", 14.0, WHITE)).changed() {
                    match system::set_autostart(on) {
                        Ok(()) => self.autostart = on,
                        Err(e) => self.say(format!("Couldn't change Start with Windows: {e}"), true),
                    }
                }
                let mut found = self.cfg.search.as_ref().is_some_and(|p| !p.is_empty());
                if !host::dev() {
                    ui.add_space(8.0);
                    let box_ = egui::Checkbox::new(&mut found, text("In Windows search", 14.0, WHITE));
                    if ui.add_enabled(self.linking.is_none(), box_).changed() {
                        self.set_links(found);
                    }
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.label(text(concat!("V", env!("CARGO_PKG_VERSION")), 13.0, GREY));
                    self.draw_update(ui);
                });
            });
        });
    }

    /// What's still missing for the address from anywhere, with the button that does it.
    fn draw_reach(&mut self, ui: &mut egui::Ui) {
        use reach::State::*;
        let (line, color, action) = match self.reach.state() {
            Off | On(_, true) => return,
            Working => ("Setting up the address...".to_string(), GREY, None),
            On(_, false) => ("Not answering from the internet yet. A new address can take 10 minutes.".to_string(), GREY, None),
            NoApp => ("Needs the free Tailscale app on this PC only.".to_string(), WARN, Some(("Get Tailscale", Some(reach::DOWNLOAD_PAGE.to_string())))),
            SignedOut => ("Sign in to Tailscale on this PC and switch it on.".to_string(), WARN, Some(("Open Tailscale", None))),
            Allow(page) => ("Tailscale asks once if a public address is fine.".to_string(), WARN, Some(("Allow it", Some(page)))),
            Failed(why) => (why, WARN, None),
        };
        ui.horizontal(|ui| {
            ui.set_min_height(28.0);
            ui.add_space(26.0);
            if let Some((label, page)) = action
                && button(ui, label).clicked()
            {
                match page {
                    Some(p) => system::open_url(&p),
                    None => reach::open_app(),
                }
            }
            ui.add(egui::Label::new(text(line, 13.0, color)).truncate());
        });
    }

    fn draw_update(&mut self, ui: &mut egui::Ui) {
        if host::dev() {
            return;
        }
        match &self.updater.state {
            update::State::Available(r) => {
                let (label, notes) = (format!("Update to V{}", r.version), r.notes.clone());
                if main_button(ui, &label).on_hover_text(notes).clicked() {
                    self.ask_update();
                }
            }
            update::State::Downloading(_) => {
                let p = self.updater.percent().unwrap_or(0);
                ui.label(text(format!("Downloading the update, {p}%"), 13.0, LILAC));
            }
            update::State::Installed => {
                ui.label(text("Restarting...", 13.0, LILAC));
            }
            update::State::Idle if self.updater.checking() => {
                ui.label(text("Checking...", 13.0, GREY));
            }
            update::State::Idle => {
                if button(ui, "Check for updates").clicked() {
                    self.updater.check_now();
                }
            }
        }
    }

    fn draw_member(&mut self, ui: &mut egui::Ui, m: &Member, up: bool) {
        let size = Vec2::new(ui.available_width(), 30.0);
        ui.allocate_ui_with_layout(size, Layout::right_to_left(Align::Center), |ui| {
            ui.set_min_height(30.0);
            ui.add_space(10.0);
            if up && m.active {
                if button(ui, "Remove").on_hover_text("Signs them out, and they can't come in again").clicked() {
                    self.confirm = Some(Confirm::Remove(m.clone()));
                }
            } else if up && button(ui, "Let back in").clicked() {
                self.ask(json!({ "do": "restore", "id": m.id }));
            }
            ui.with_layout(Layout::left_to_right(Align::Center), |ui| {
                dot(ui, 4.0, if m.online { LILAC } else { DARK_GREY });
                ui.add(egui::Label::new(text(m.name.as_str(), 15.0, if m.online { WHITE } else { GREY })).truncate());
                let state = if !m.active {
                    "removed".to_string()
                } else if m.online {
                    "online".to_string()
                } else {
                    ago(m.last_seen)
                };
                ui.add(egui::Label::new(text(format!("{}, {state}", m.role), 13.0, if m.online { LILAC } else { GREY })).truncate());
            });
        });
    }

    fn draw_confirm(&mut self, ctx: &egui::Context) {
        let Some(c) = &self.confirm else { return };
        let (title, body, yes, danger) = match c {
            Confirm::Remove(m) => (
                format!("Remove {}?", m.name),
                "They're signed out and can't come in again. Their reports and hours stay, and you can let them back in.".to_string(),
                "Remove",
                true,
            ),
            Confirm::Team => (
                "Let the team connect?".to_string(),
                "Anyone on the same network can then open the sign-in page. The connection isn't encrypted, so only do this on a \
                 network you trust. Windows may ask about Node.js: allow private networks only."
                    .to_string(),
                "Let them connect",
                false,
            ),
            Confirm::Anywhere => (
                "Open Hub to your team from anywhere?".to_string(),
                "You get a secure web address through Tailscale. Anyone who has it can open the sign-in page, so everyone needs a \
                 strong password. Teammates install nothing. Tailscale has to be on this PC, signed in."
                    .to_string(),
                "Turn it on",
                false,
            ),
            Confirm::Update(n) => (
                "Update now?".to_string(),
                format!("{n} online now. Hub is away for a few seconds, then everyone can go on."),
                "Update",
                false,
            ),
            Confirm::Quit(n) => (
                "Quit the server?".to_string(),
                format!("{n} online now. Hub stops working for everyone until you start it again."),
                "Quit server",
                false,
            ),
        };
        let mut answer = None;
        let closed = modal(ctx, |ui| {
            ui.set_width(380.0);
            ui.spacing_mut().item_spacing = Vec2::new(8.0, 10.0);
            ui.label(text(title, 17.0, WHITE));
            ui.label(text(body, 14.0, GREY));
            ui.horizontal(|ui| {
                if (if danger { danger_button(ui, yes) } else { main_button(ui, yes) }).clicked() {
                    answer = Some(true);
                }
                if button(ui, "Cancel").clicked() {
                    answer = Some(false);
                }
            });
        });
        if answer.is_none() && !closed {
            return;
        }
        match self.confirm.take().filter(|_| answer == Some(true)) {
            Some(Confirm::Remove(m)) => self.ask(json!({ "do": "remove", "id": m.id })),
            Some(Confirm::Team) => self.set_team(true),
            Some(Confirm::Anywhere) => self.set_anywhere(true),
            Some(Confirm::Update(_)) => self.updater.install(self.waker()),
            Some(Confirm::Quit(_)) => self.quit = true,
            None => {}
        }
    }
}

impl ApplicationHandler<Ev> for App {
    fn resumed(&mut self, _: &ActiveEventLoop) {
        if self.tray.is_none() {
            self.make_tray();
        }
    }

    fn user_event(&mut self, _: &ActiveEventLoop, event: Ev) {
        match event {
            Ev::Wake => {}
            Ev::Show => self.show = true,
            Ev::Menu(m) => match self.menu.iter().position(|i| i.as_ref() == Some(&m.id)) {
                Some(0) if matches!(self.run, Run::Up(_)) => system::open_url(&self.local_url()),
                Some(0 | 1) => self.show = true,
                Some(2) => self.ask_quit(),
                _ => {}
            },
        }
        if let Some(v) = &self.view {
            v.window.request_redraw();
        }
    }

    fn window_event(&mut self, _: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        let Some(mut view) = self.view.take() else { return };
        if view.input.on_window_event(&view.window, &event).repaint {
            view.window.request_redraw();
        }
        match event {
            WindowEvent::CloseRequested => {
                self.confirm = None;
                self.quit |= self.tray.is_none(); // no way back to it
                return; // the window goes, the server stays
            }
            WindowEvent::Resized(s) => {
                view.resize(s.width, s.height);
                view.window.request_redraw();
            }
            WindowEvent::RedrawRequested => view.frame(|ui| self.draw(ui)),
            _ => {}
        }
        self.view = Some(view);
    }

    fn about_to_wait(&mut self, event_loop: &ActiveEventLoop) {
        self.tick();
        if self.quit {
            (self.view, self.tray) = (None, None);
            event_loop.exit();
            return;
        }
        if std::mem::take(&mut self.show) {
            self.updater.check_soon();
            match &self.view {
                Some(v) => {
                    v.window.set_minimized(false);
                    v.window.focus_window();
                }
                None => self.view = View::new(event_loop, title()).ok(),
            }
        }
        let mut next = Instant::now() + TICK;
        if let Some(v) = &mut self.view {
            if v.drawn.elapsed() >= TICK || v.repaint_at.is_some_and(|t| Instant::now() >= t) {
                v.repaint_at = None;
                v.drawn = Instant::now();
                v.window.request_redraw();
            }
            next = next.min(v.repaint_at.unwrap_or(next));
        }
        event_loop.set_control_flow(ControlFlow::WaitUntil(next));
    }
}
