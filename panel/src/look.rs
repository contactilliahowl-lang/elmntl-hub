//! Colours, font and buttons, the same as ELMNTL Board Server's window.

use std::sync::Arc;

use egui::{Color32, FontData, FontDefinitions, FontFamily, FontId, Pos2, Response, RichText, Sense, Stroke, Ui, Vec2};

pub const WHITE: Color32 = Color32::from_rgb(0xd7, 0xd7, 0xd7);
pub const GREY: Color32 = Color32::from_rgb(0x82, 0x87, 0x8c);
pub const DARK_GREY: Color32 = Color32::from_rgb(0x43, 0x49, 0x50);
pub const LILAC: Color32 = Color32::from_rgb(0xc2, 0xbc, 0xff);
pub const WARN: Color32 = Color32::from_rgb(0xff, 0x9f, 0x6e);
pub const BG: Color32 = Color32::from_rgb(0x0d, 0x0d, 0x0d);
const INK: Color32 = Color32::from_rgb(0x14, 0x12, 0x22);

pub fn font(size: f32) -> FontId {
    FontId::proportional(size)
}
pub fn text(s: impl Into<String>, size: f32, color: Color32) -> RichText {
    RichText::new(s).font(font(size)).color(color)
}
fn mix(a: Color32, b: Color32, t: f32) -> Color32 {
    let l = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round() as u8;
    Color32::from_rgb(l(a.r(), b.r()), l(a.g(), b.g()), l(a.b(), b.b()))
}

pub fn install(ctx: &egui::Context) {
    let mut fonts = FontDefinitions::default();
    fonts.font_data.insert("Rubik".into(), Arc::new(FontData::from_static(include_bytes!("../assets/Rubik-Regular.ttf"))));
    fonts.families.entry(FontFamily::Proportional).or_default().insert(0, "Rubik".into());
    ctx.set_fonts(fonts);
    ctx.all_styles_mut(|s| {
        let mut v = egui::Visuals::dark();
        v.window_fill = Color32::from_rgb(0x15, 0x16, 0x17);
        v.window_stroke = Stroke::new(1.0, DARK_GREY);
        v.popup_shadow = egui::Shadow::NONE;
        v.selection.bg_fill = LILAC.gamma_multiply(0.35);
        v.selection.stroke = Stroke::new(1.0, LILAC);
        v.widgets.inactive.bg_fill = Color32::from_rgb(0x2a, 0x2d, 0x31);
        v.widgets.inactive.fg_stroke = Stroke::new(1.5, WHITE);
        v.widgets.active.fg_stroke = Stroke::new(1.5, LILAC);
        s.visuals = v;
    });
}

fn key(ui: &mut Ui, label: &str, paint: impl Fn(f32) -> (Color32, Color32)) -> Response {
    let size = ui.painter().layout_no_wrap(label.to_string(), font(14.0), WHITE).size();
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(size.x + 22.0, 28.0), Sense::click());
    let on = resp.hovered() || resp.has_focus();
    let (fill, ink) = paint(ui.ctx().animate_bool_with_time(resp.id.with("hover"), on, 0.12));
    let g = ui.painter().layout_no_wrap(label.to_string(), font(14.0), ink);
    ui.painter().rect_filled(rect, 8.0, fill);
    ui.painter().galley(rect.center() - size * 0.5, g, ink);
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
}
pub fn button(ui: &mut Ui, label: &str) -> Response {
    key(ui, label, |t| (mix(Color32::from_rgb(0x17, 0x18, 0x1a), Color32::from_rgb(0x2b, 0x2f, 0x34), t), WHITE))
}
pub fn main_button(ui: &mut Ui, label: &str) -> Response {
    key(ui, label, |t| (mix(LILAC, Color32::WHITE, t), INK))
}
pub fn danger_button(ui: &mut Ui, label: &str) -> Response {
    key(ui, label, |t| (mix(Color32::from_rgb(0x4a, 0x1c, 0x22), Color32::from_rgb(0x86, 0x22, 0x2e), t), WHITE))
}

/// A tab over the list: lilac underline when it's the one showing.
pub fn tab(ui: &mut Ui, label: &str, on: bool) -> Response {
    let size = ui.painter().layout_no_wrap(label.to_string(), font(13.0), WHITE).size();
    let (r, resp) = ui.allocate_exact_size(Vec2::new(size.x + 16.0, 24.0), Sense::click());
    let color = if on || resp.hovered() { WHITE } else { GREY };
    let g = ui.painter().layout_no_wrap(label.to_string(), font(13.0), color);
    ui.painter().galley(Pos2::new(r.left() + 8.0, r.center().y - size.y * 0.5 - 2.0), g, color);
    if on {
        ui.painter().hline(r.left() + 8.0..=r.right() - 8.0, r.bottom() - 2.0, Stroke::new(2.0, LILAC));
    }
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
}
pub fn dot(ui: &mut Ui, radius: f32, color: Color32) {
    let (r, _) = ui.allocate_exact_size(Vec2::new(12.0, 28.0), Sense::hover());
    ui.painter().circle_filled(r.center(), radius, color);
}
/// A box over the window. True: it was closed (Esc, or a click beside it).
pub fn modal(ctx: &egui::Context, draw: impl FnOnce(&mut Ui)) -> bool {
    let frame = egui::Frame::NONE
        .fill(Color32::from_rgb(0x12, 0x13, 0x16))
        .stroke(Stroke::new(1.0, DARK_GREY))
        .corner_radius(20.0)
        .inner_margin(egui::Margin::same(24));
    egui::Modal::new(egui::Id::unique("confirm")).backdrop_color(Color32::from_black_alpha(150)).frame(frame).show(ctx, draw).should_close()
}

pub fn size_text(bytes: u64) -> String {
    if bytes >= 1_000_000 { format!("{:.1} MB", bytes as f64 / 1e6) } else { format!("{} KB", (bytes / 1000).max(1)) }
}
/// "last here 3 hours ago" (`ms`: since 1970).
pub fn ago(ms: u64) -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    match now.saturating_sub(ms / 1000) {
        _ if ms == 0 => "not here yet".into(),
        s if s < 7200 => format!("last here {} min ago", (s / 60).max(1)),
        s if s < 86_400 => format!("last here {} hours ago", s / 3600),
        s if s < 172_800 => "last here yesterday".into(),
        s => format!("last here {} days ago", s / 86_400),
    }
}
