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

/// A corner of the toggle's shapes in the design (46 x 25): start, two handles, end.
type Corner = [(f32, f32); 4];
const FIELD: [Corner; 6] = [
    [(6.203, 2.386), (7.113, 0.904), (8.727, 0.0), (10.466, 0.0)],
    [(35.535, 0.0), (37.273, 0.0), (38.888, 0.904), (39.797, 2.386)],
    [(44.397, 9.886), (45.38, 11.49), (45.38, 13.51), (44.397, 15.114)],
    [(39.797, 22.614), (38.888, 24.096), (37.273, 25.0), (35.535, 25.0)],
    [(10.466, 25.0), (8.727, 25.0), (7.113, 24.096), (6.203, 22.614)],
    [(1.603, 15.114), (0.62, 13.51), (0.62, 11.49), (1.603, 9.886)],
];
const KNOB: [Corner; 6] = [
    [(8.718, 3.434), (9.263, 2.543), (10.232, 2.0), (11.276, 2.0)],
    [(20.058, 2.0), (21.102, 2.0), (22.071, 2.543), (22.616, 3.434)],
    [(27.208, 10.934), (27.797, 11.895), (27.797, 13.105), (27.208, 14.066)],
    [(22.616, 21.566), (22.071, 22.457), (21.102, 23.0), (20.058, 23.0)],
    [(11.276, 23.0), (10.232, 23.0), (9.263, 22.457), (8.718, 21.566)],
    [(4.126, 14.066), (3.537, 13.105), (3.537, 11.895), (4.126, 10.934)],
];
const KNOB_WAY: f32 = 14.833;

fn shape(corners: &[Corner; 6], at: Pos2, scale: f32) -> Vec<Pos2> {
    let point = |c: &Corner, t: f32| {
        let u = 1.0 - t;
        let k = [u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t];
        let sum = |of: fn(&(f32, f32)) -> f32| c.iter().zip(k).map(|(p, k)| of(p) * k).sum::<f32>();
        at + Vec2::new(sum(|p| p.0), sum(|p| p.1)) * scale
    };
    corners.iter().flat_map(|c| (0..=8).map(move |i| point(c, i as f32 / 8.0))).collect()
}

/// On or off, with its name beside it. The same toggle as in the app.
pub fn toggle(ui: &mut Ui, on: &mut bool, label: &str) -> Response {
    const SCALE: f32 = 0.7;
    let (w, h) = (46.0 * SCALE, 25.0 * SCALE);
    let color = if ui.is_enabled() { WHITE } else { GREY };
    let g = ui.painter().layout_no_wrap(label.to_string(), font(14.0), color);
    let size = g.size();
    let (r, mut resp) = ui.allocate_exact_size(Vec2::new(w + 8.0 + size.x, size.y.max(h)), Sense::click());
    if resp.clicked() {
        *on = !*on;
        resp.mark_changed();
    }
    resp.widget_info(|| egui::WidgetInfo::selected(egui::Role::CheckBox, ui.is_enabled(), *on, label));
    let t = ui.ctx().animate_bool_with_time(resp.id, *on, 0.35);
    let at = Pos2::new(r.left(), r.center().y - h * 0.5);
    let field = mix(Color32::from_rgb(0x1b, 0x1b, 0x1d), Color32::from_rgb(0xa7, 0xa0, 0xed), t);
    let edge = if resp.has_focus() { Stroke::new(1.5, WHITE) } else { Stroke::NONE };
    ui.painter().add(egui::Shape::convex_polygon(shape(&FIELD, at, SCALE), field, edge));
    let knob = shape(&KNOB, at + Vec2::new(KNOB_WAY * t * SCALE, 0.0), SCALE);
    ui.painter().add(egui::Shape::convex_polygon(knob, Color32::from_rgb(0x0a, 0x0a, 0x0a), Stroke::NONE));
    ui.painter().galley(Pos2::new(r.left() + w + 8.0, r.center().y - size.y * 0.5), g, color);
    resp.on_hover_cursor(egui::CursorIcon::PointingHand)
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
