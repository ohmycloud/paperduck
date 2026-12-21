use crate::{
    error::{AppError, Result},
    models::Snapshot,
};
use resvg::{tiny_skia, usvg};
use std::fmt::Write;

pub struct Renderer {
    options: usvg::Options<'static>,
}
#[derive(Clone, Copy)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

/// Data loading is separate from presentation. Widgets consume the same consistent snapshot.
pub trait Widget {
    fn render(&self, snapshot: &Snapshot, area: Rect, svg: &mut String);
}
pub struct InventoryWidget;
pub struct ChoresWidget;
pub struct MealsWidget;

fn meal_slot_label(slot: &str) -> &'static str {
    match slot {
        "breakfast" => "早餐",
        "lunch" => "午餐",
        "dinner" => "晚餐",
        _ => "加餐",
    }
}

fn active_modules(s: &Snapshot) -> Vec<&str> {
    let valid: Vec<&str> = s
        .config
        .modules
        .iter()
        .map(String::as_str)
        .filter(|m| matches!(*m, "ingredients" | "chores" | "meals"))
        .collect();
    if valid.is_empty() {
        vec!["ingredients", "chores", "meals"]
    } else {
        valid
    }
}

fn render_module(name: &str, s: &Snapshot, area: Rect, svg: &mut String) {
    match name {
        "ingredients" => InventoryWidget.render(s, area, svg),
        "chores" => ChoresWidget.render(s, area, svg),
        "meals" => MealsWidget.render(s, area, svg),
        _ => {}
    }
}

fn module_want_height(name: &str, s: &Snapshot, row_h: f32) -> f32 {
    let count = match name {
        "ingredients" => s.ingredients.len(),
        "chores" => s.chores.iter().filter(|c| !c.completed).count(),
        "meals" => s.meals.iter().filter(|m| m.meal_date >= s.date).count(),
        _ => 0,
    };
    66.0 + count.max(1) as f32 * row_h
}

fn allocate_heights(wants: &[f32], avail_h: f32, min_h: f32) -> Vec<f32> {
    let n = wants.len();
    if n == 0 {
        return vec![];
    }
    if n == 1 {
        return vec![avail_h.max(0.0)];
    }
    let floor = min_h.min(avail_h / n as f32);
    let extra_pool = (avail_h - floor * n as f32).max(0.0);
    let extras: Vec<f32> = wants.iter().map(|w| (*w - floor).max(0.0)).collect();
    let extra_sum: f32 = extras.iter().sum();
    if extra_sum <= 0.0 {
        vec![avail_h / n as f32; n]
    } else {
        extras
            .into_iter()
            .map(|e| floor + extra_pool * (e / extra_sum))
            .collect()
    }
}

pub fn escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}
fn shortened(value: &str, max: usize) -> String {
    if value.chars().count() <= max {
        value.into()
    } else {
        format!(
            "{}…",
            value
                .chars()
                .take(max.saturating_sub(1))
                .collect::<String>()
        )
    }
}
fn text(svg: &mut String, x: f32, y: f32, size: u32, value: &str) {
    text_styled(svg, x, y, size, false, "#000", "start", value);
}
#[allow(clippy::too_many_arguments)]
fn text_styled(
    svg: &mut String,
    x: f32,
    y: f32,
    size: u32,
    bold: bool,
    fill: &str,
    anchor: &str,
    value: &str,
) {
    let weight = if bold { r#" font-weight="700""# } else { "" };
    let anchor_attr = if anchor == "start" { "" } else { anchor };
    let _ = write!(
        svg,
        r#"<text x="{x}" y="{y}" font-size="{size}" fill="{fill}"{weight}{anchor_attr}>{}</text>"#,
        escape(value)
    );
}
fn text_right(svg: &mut String, x: f32, y: f32, size: u32, bold: bool, fill: &str, value: &str) {
    text_styled(svg, x, y, size, bold, fill, r#" text-anchor="end""#, value);
}
fn text_center(svg: &mut String, x: f32, y: f32, size: u32, bold: bool, fill: &str, value: &str) {
    text_styled(
        svg,
        x,
        y,
        size,
        bold,
        fill,
        r#" text-anchor="middle""#,
        value,
    );
}
fn line(svg: &mut String, x: f32, y: f32, width: f32, stroke: &str, stroke_width: f32) {
    let _ = write!(
        svg,
        r#"<path d="M{x} {y}h{width}" stroke="{stroke}" stroke-width="{stroke_width}"/>"#
    );
}
/// Approximate visual width of a string in em units (CJK = 1.0, punctuation/ASCII = ~0.58).
fn visual_em(value: &str) -> f32 {
    value
        .chars()
        .map(|c| match c {
            ' ' => 0.35,
            '·' => 0.55,
            c if c.is_ascii() => 0.60,
            _ => 1.0,
        })
        .sum()
}
#[derive(Clone, Copy)]
enum BadgeStyle {
    /// Solid black background, white bold text (expired / today / overdue).
    Inverted,
    /// Thick black border, white background, black bold text (expiring soon / due today).
    Outlined,
}
/// Draw a right-aligned status pill whose right edge sits at `right_x` and vertical center at `center_y`.
fn badge_right(
    svg: &mut String,
    right_x: f32,
    center_y: f32,
    font_size: u32,
    style: BadgeStyle,
    label: &str,
) -> f32 {
    let pad_x = font_size as f32 * 0.65;
    let width = (visual_em(label) * font_size as f32 + pad_x * 2.0).ceil();
    let height = (font_size as f32 * 1.62).ceil();
    let x = right_x - width;
    let y = center_y - height / 2.0;
    let (bg, fg, stroke) = match style {
        BadgeStyle::Inverted => ("#000", "#fff", ""),
        BadgeStyle::Outlined => ("#fff", "#000", r##" stroke="#000" stroke-width="3""##),
    };
    let _ = write!(
        svg,
        r#"<rect x="{x}" y="{y}" width="{width}" height="{height}" rx="8" fill="{bg}"{stroke}/>"#
    );
    let baseline = center_y + font_size as f32 * 0.35;
    text_center(svg, x + width / 2.0, baseline, font_size, true, fg, label);
    width
}
fn section_header(svg: &mut String, area: Rect, wide: bool, title: &str, count_text: &str) -> f32 {
    let (x, y) = (area.x, area.y);
    if wide {
        let _ = write!(
            svg,
            r##"<rect x="{x}" y="{}" width="10" height="40" rx="3" fill="#000"/>"##,
            y + 4.0
        );
        text_styled(svg, x + 22.0, y + 38.0, 40, true, "#000", "start", title);
        text_right(svg, x + area.width, y + 37.0, 28, true, "#333", count_text);
        line(svg, x, y + 56.0, area.width, "#000", 2.5);
        66.0
    } else {
        let _ = write!(
            svg,
            r##"<rect x="{x}" y="{}" width="8" height="32" rx="2" fill="#000"/>"##,
            y + 4.0
        );
        text_styled(svg, x + 18.0, y + 31.0, 32, true, "#000", "start", title);
        text_right(svg, x + area.width, y + 30.0, 24, true, "#333", count_text);
        line(svg, x, y + 46.0, area.width, "#000", 2.0);
        54.0
    }
}
fn ingredient_status(
    days: i64,
    expiring_days: u32,
    expires_on: &str,
) -> (String, Option<BadgeStyle>) {
    if days < 0 {
        ("已过期 · 请丢弃".to_string(), Some(BadgeStyle::Inverted))
    } else if days == 0 {
        ("今日到期".to_string(), Some(BadgeStyle::Inverted))
    } else if days <= expiring_days as i64 {
        (format!("{days} 天内到期"), Some(BadgeStyle::Outlined))
    } else {
        (expires_on.to_string(), None)
    }
}
impl Widget for InventoryWidget {
    fn render(&self, s: &Snapshot, area: Rect, svg: &mut String) {
        let wide = area.width >= 600.0;
        let (x, y) = (area.x, area.y);
        let header_h = section_header(
            svg,
            area,
            wide,
            "冰箱食材",
            &format!("共 {} 项", s.ingredients.len()),
        );
        let compact = wide && area.height < 420.0;
        let row_h = if wide {
            if compact { 92.0 } else { 112.0 }
        } else {
            88.0
        };
        let overflow_h = if wide { 38.0 } else { 30.0 };
        let usable_h = (area.height - header_h).max(0.0);
        let max_rows = (usable_h / row_h).floor() as usize;
        let rows = if s.ingredients.len() > max_rows {
            ((usable_h - overflow_h).max(0.0) / row_h).floor() as usize
        } else {
            max_rows
        };
        if s.ingredients.is_empty() {
            text_styled(
                svg,
                x,
                y + header_h + if wide { 54.0 } else { 42.0 },
                if wide { 32 } else { 24 },
                false,
                "#333",
                "start",
                "冰箱空空，记下新鲜食材吧",
            );
            return;
        }
        let today = chrono::NaiveDate::parse_from_str(&s.date, "%Y-%m-%d").unwrap();
        for (i, item) in s.ingredients.iter().take(rows).enumerate() {
            let row_top = y + header_h + i as f32 * row_h;
            let days = chrono::NaiveDate::parse_from_str(&item.expires_on, "%Y-%m-%d")
                .unwrap()
                .signed_duration_since(today)
                .num_days();
            let (label, badge) = ingredient_status(days, s.config.expiring_days, &item.expires_on);
            let title_text = format!("{}  {}{}", item.name, item.quantity, item.unit);
            if wide {
                let title_size = if compact { 34 } else { 38 };
                let sub_size = if compact { 23 } else { 26 };
                let title_y = if compact { 38.0 } else { 44.0 };
                let sub_y = if compact { 72.0 } else { 86.0 };
                let badge_y = if compact { 28.0 } else { 32.0 };
                let badge_w = match badge {
                    Some(style) => badge_right(
                        svg,
                        x + area.width,
                        row_top + badge_y,
                        if compact { 23 } else { 26 },
                        style,
                        &label,
                    ),
                    None => {
                        text_right(
                            svg,
                            x + area.width,
                            row_top + title_y,
                            if compact { 25 } else { 28 },
                            true,
                            "#333",
                            &label,
                        );
                        visual_em(&label) * if compact { 25.0 } else { 28.0 }
                    }
                };
                let max_chars =
                    (((area.width - badge_w - 28.0) / title_size as f32).floor() as usize).max(6);
                text_styled(
                    svg,
                    x,
                    row_top + title_y,
                    title_size,
                    true,
                    "#000",
                    "start",
                    &shortened(&title_text, max_chars),
                );
                let sub = if days < 0 {
                    format!("{} · 原到期 {}", item.location, item.expires_on)
                } else if badge.is_some() {
                    format!("{} · 到期 {}", item.location, item.expires_on)
                } else {
                    item.location.clone()
                };
                text_styled(
                    svg,
                    x,
                    row_top + sub_y,
                    sub_size,
                    false,
                    "#333",
                    "start",
                    &shortened(&sub, 32),
                );
                line(svg, x, row_top + row_h - 4.0, area.width, "#999", 1.5);
            } else {
                let max_chars = ((area.width / 30.0).floor() as usize).max(8);
                text_styled(
                    svg,
                    x,
                    row_top + 34.0,
                    30,
                    true,
                    "#000",
                    "start",
                    &shortened(&title_text, max_chars),
                );
                let badge_w = match badge {
                    Some(style) => {
                        badge_right(svg, x + area.width, row_top + 61.0, 20, style, &label)
                    }
                    None => {
                        text_right(
                            svg,
                            x + area.width,
                            row_top + 70.0,
                            22,
                            false,
                            "#333",
                            &label,
                        );
                        visual_em(&label) * 22.0
                    }
                };
                let sub_max = (((area.width - badge_w - 16.0) / 22.0).floor() as usize).max(4);
                text_styled(
                    svg,
                    x,
                    row_top + 70.0,
                    22,
                    false,
                    "#333",
                    "start",
                    &shortened(&item.location, sub_max),
                );
                line(svg, x, row_top + row_h - 3.0, area.width, "#999", 1.0);
            }
        }
        if s.ingredients.len() > rows {
            text_styled(
                svg,
                x,
                y + area.height - 6.0,
                if wide { 24 } else { 20 },
                true,
                "#333",
                "start",
                &format!("另有 {} 项，请在手机查看", s.ingredients.len() - rows),
            );
        }
    }
}
impl Widget for ChoresWidget {
    fn render(&self, s: &Snapshot, area: Rect, svg: &mut String) {
        let wide = area.width >= 600.0;
        let pending: Vec<_> = s.chores.iter().filter(|c| !c.completed).collect();
        let (x, y) = (area.x, area.y);
        let header_h = section_header(
            svg,
            area,
            wide,
            "家庭待办",
            &format!("待办 {} 项", pending.len()),
        );
        let compact = wide && area.height < 420.0;
        let row_h = if wide {
            if compact { 92.0 } else { 112.0 }
        } else {
            88.0
        };
        let overflow_h = if wide { 38.0 } else { 30.0 };
        let usable_h = (area.height - header_h).max(0.0);
        let max_rows = (usable_h / row_h).floor() as usize;
        let rows = if pending.len() > max_rows {
            ((usable_h - overflow_h).max(0.0) / row_h).floor() as usize
        } else {
            max_rows
        };
        if pending.is_empty() {
            text_styled(
                svg,
                x,
                y + header_h + if wide { 54.0 } else { 42.0 },
                if wide { 32 } else { 24 },
                false,
                "#333",
                "start",
                "都完成了，享受家的时光",
            );
            return;
        }
        for (i, item) in pending.iter().take(rows).enumerate() {
            let row_top = y + header_h + i as f32 * row_h;
            let (status, badge) = if item.due_on < s.date {
                ("已逾期", Some(BadgeStyle::Inverted))
            } else if item.due_on == s.date {
                ("今天到期", Some(BadgeStyle::Outlined))
            } else {
                (item.due_on.as_str(), None)
            };
            if wide {
                let title_size = if compact { 34 } else { 38 };
                let sub_size = if compact { 23 } else { 26 };
                let title_y = if compact { 38.0 } else { 44.0 };
                let sub_y = if compact { 72.0 } else { 86.0 };
                let badge_y = if compact { 28.0 } else { 32.0 };
                let badge_w = match badge {
                    Some(style) => badge_right(
                        svg,
                        x + area.width,
                        row_top + badge_y,
                        if compact { 23 } else { 26 },
                        style,
                        status,
                    ),
                    None => {
                        text_right(
                            svg,
                            x + area.width,
                            row_top + title_y,
                            if compact { 25 } else { 28 },
                            true,
                            "#333",
                            status,
                        );
                        visual_em(status) * if compact { 25.0 } else { 28.0 }
                    }
                };
                let max_chars =
                    (((area.width - badge_w - 28.0) / title_size as f32).floor() as usize).max(6);
                text_styled(
                    svg,
                    x,
                    row_top + title_y,
                    title_size,
                    true,
                    "#000",
                    "start",
                    &shortened(&item.title, max_chars),
                );
                let sub = if badge.is_some() {
                    format!("负责人：{} · 截止 {}", item.assignee, item.due_on)
                } else {
                    format!("负责人：{}", item.assignee)
                };
                text_styled(
                    svg,
                    x,
                    row_top + sub_y,
                    sub_size,
                    false,
                    "#333",
                    "start",
                    &shortened(&sub, 32),
                );
                line(svg, x, row_top + row_h - 4.0, area.width, "#999", 1.5);
            } else {
                let max_chars = ((area.width / 30.0).floor() as usize).max(6);
                text_styled(
                    svg,
                    x,
                    row_top + 34.0,
                    30,
                    true,
                    "#000",
                    "start",
                    &shortened(&item.title, max_chars),
                );
                let badge_w = match badge {
                    Some(style) => {
                        badge_right(svg, x + area.width, row_top + 61.0, 20, style, status)
                    }
                    None => {
                        text_right(
                            svg,
                            x + area.width,
                            row_top + 70.0,
                            22,
                            false,
                            "#333",
                            status,
                        );
                        visual_em(status) * 22.0
                    }
                };
                let sub_max = (((area.width - badge_w - 16.0) / 22.0).floor() as usize).max(4);
                text_styled(
                    svg,
                    x,
                    row_top + 70.0,
                    22,
                    false,
                    "#333",
                    "start",
                    &shortened(&item.assignee, sub_max),
                );
                line(svg, x, row_top + row_h - 3.0, area.width, "#999", 1.0);
            }
        }
        if pending.len() > rows {
            text_styled(
                svg,
                x,
                y + area.height - 6.0,
                if wide { 24 } else { 20 },
                true,
                "#333",
                "start",
                &format!("另有 {} 项待办", pending.len() - rows),
            );
        }
    }
}
impl Widget for MealsWidget {
    fn render(&self, s: &Snapshot, area: Rect, svg: &mut String) {
        let wide = area.width >= 600.0;
        let upcoming: Vec<_> = s.meals.iter().filter(|m| m.meal_date >= s.date).collect();
        let today_count = upcoming.iter().filter(|m| m.meal_date == s.date).count();
        let count_text = if today_count > 0 {
            format!("今日 {} 餐", today_count)
        } else if !upcoming.is_empty() {
            format!("计划 {} 餐", upcoming.len())
        } else {
            "今日待定".into()
        };
        let (x, y) = (area.x, area.y);
        let header_h = section_header(svg, area, wide, "朴素一餐", &count_text);
        let compact = wide && area.height < 420.0;
        let row_h = if wide {
            if compact { 92.0 } else { 112.0 }
        } else {
            88.0
        };
        let overflow_h = if wide { 38.0 } else { 30.0 };
        let usable_h = (area.height - header_h).max(0.0);
        let max_rows = (usable_h / row_h).floor() as usize;
        let rows = if upcoming.len() > max_rows {
            ((usable_h - overflow_h).max(0.0) / row_h).floor() as usize
        } else {
            max_rows
        };
        if upcoming.is_empty() {
            text_styled(
                svg,
                x,
                y + header_h + if wide { 54.0 } else { 42.0 },
                if wide { 32 } else { 24 },
                false,
                "#333",
                "start",
                "今天吃点什么？在手机记下今日三餐",
            );
            return;
        }
        for (i, item) in upcoming.iter().take(rows).enumerate() {
            let row_top = y + header_h + i as f32 * row_h;
            let slot_name = meal_slot_label(&item.slot);
            let is_today = item.meal_date == s.date;
            let (badge_label, style) = if is_today {
                (format!("今日 · {slot_name}"), BadgeStyle::Inverted)
            } else {
                let short_date = item.meal_date.get(5..).unwrap_or(&item.meal_date);
                (format!("{short_date} · {slot_name}"), BadgeStyle::Outlined)
            };
            if wide {
                let title_size = if compact { 34 } else { 38 };
                let sub_size = if compact { 23 } else { 26 };
                let title_y = if compact { 38.0 } else { 44.0 };
                let sub_y = if compact { 72.0 } else { 86.0 };
                let badge_y = if compact { 28.0 } else { 32.0 };
                let badge_w = badge_right(
                    svg,
                    x + area.width,
                    row_top + badge_y,
                    if compact { 23 } else { 26 },
                    style,
                    &badge_label,
                );
                let max_chars =
                    (((area.width - badge_w - 28.0) / title_size as f32).floor() as usize).max(6);
                text_styled(
                    svg,
                    x,
                    row_top + title_y,
                    title_size,
                    true,
                    "#000",
                    "start",
                    &shortened(&item.dishes, max_chars),
                );
                let sub = if !item.note.trim().is_empty() {
                    item.note.clone()
                } else if is_today {
                    format!("今日{}菜单", slot_name)
                } else {
                    format!("{} · {}", item.meal_date, slot_name)
                };
                text_styled(
                    svg,
                    x,
                    row_top + sub_y,
                    sub_size,
                    false,
                    "#333",
                    "start",
                    &shortened(&sub, 34),
                );
                line(svg, x, row_top + row_h - 4.0, area.width, "#999", 1.5);
            } else {
                let max_chars = ((area.width / 30.0).floor() as usize).max(6);
                text_styled(
                    svg,
                    x,
                    row_top + 34.0,
                    30,
                    true,
                    "#000",
                    "start",
                    &shortened(&item.dishes, max_chars),
                );
                let compact_badge = if is_today {
                    slot_name.to_string()
                } else {
                    badge_label
                };
                let badge_w = badge_right(
                    svg,
                    x + area.width,
                    row_top + 61.0,
                    20,
                    style,
                    &compact_badge,
                );
                let sub = if !item.note.trim().is_empty() {
                    item.note.clone()
                } else {
                    item.meal_date.clone()
                };
                let sub_max = (((area.width - badge_w - 16.0) / 22.0).floor() as usize).max(4);
                text_styled(
                    svg,
                    x,
                    row_top + 70.0,
                    22,
                    false,
                    "#333",
                    "start",
                    &shortened(&sub, sub_max),
                );
                line(svg, x, row_top + row_h - 3.0, area.width, "#999", 1.0);
            }
        }
        if upcoming.len() > rows {
            text_styled(
                svg,
                x,
                y + area.height - 6.0,
                if wide { 24 } else { 20 },
                true,
                "#333",
                "start",
                &format!("另有 {} 餐计划", upcoming.len() - rows),
            );
        }
    }
}
impl Renderer {
    pub fn new(font: Option<&str>) -> Result<Self> {
        let mut options = usvg::Options::default();
        options.fontdb_mut().load_system_fonts();
        if let Some(path) = font {
            let p = std::path::Path::new(path);
            if p.is_dir() {
                options.fontdb_mut().load_fonts_dir(p);
            } else {
                options
                    .fontdb_mut()
                    .load_font_file(p)
                    .map_err(|e| AppError::Internal(format!("字体加载失败 {path}: {e}")))?;
            }
        }
        let families = [
            "Noto Sans CJK SC",
            "Noto Sans SC",
            "Source Han Sans SC",
            "PingFang SC",
            "Heiti SC",
            "Microsoft YaHei",
        ];
        let family = families.iter().find(|name| {
            options
                .fontdb
                .faces()
                .any(|face| face.families.iter().any(|(f, _)| f == **name))
        });
        options.font_family = family.copied().unwrap_or("sans-serif").to_string();
        if family.is_none() {
            tracing::warn!(
                "未检测到中文字体；请安装 fonts-noto-cjk 或设置 PAPERDUCK_FONT，否则中文可能显示为空白"
            );
        }
        Ok(Self { options })
    }
    pub fn svg(&self, s: &Snapshot, width: u32, height: u32) -> String {
        let h = height as f32 / width as f32 * 1000.0;
        let portrait = height >= width;
        let mut svg = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 1000 {h}"><rect width="1000" height="{h}" fill="white"/><g fill="black" font-family="{}">"#,
            escape(&self.options.font_family)
        );
        let modules = active_modules(s);
        let footer_text = if modules.contains(&"ingredients") {
            "PAPERDUCK / 家的日常 · 过期食材请勿食用"
        } else {
            "PAPERDUCK / 家的日常 · 一蔬一饭，日日是好日"
        };
        if portrait {
            text_styled(
                &mut svg,
                36.0,
                68.0,
                52,
                true,
                "#000",
                "start",
                &shortened(&s.config.title, 12),
            );
            text_right(&mut svg, 964.0, 66.0, 34, true, "#333", &s.date);
            line(&mut svg, 36.0, 94.0, 928.0, "#000", 4.0);

            let top_y = 118.0;
            let footer_h = 54.0;
            let gap = if modules.len() >= 3 { 24.0 } else { 34.0 };
            let avail_h =
                (h - top_y - footer_h - gap * (modules.len().saturating_sub(1)) as f32).max(300.0);
            let est_row_h = if modules.len() >= 3 { 92.0 } else { 112.0 };
            let min_h = if modules.len() >= 3 { 220.0 } else { 280.0 };
            let wants: Vec<f32> = modules
                .iter()
                .map(|m| module_want_height(m, s, est_row_h))
                .collect();
            let heights = allocate_heights(&wants, avail_h, min_h);
            let mut cursor_y = top_y;
            for (module, mod_h) in modules.iter().zip(heights) {
                render_module(
                    module,
                    s,
                    Rect {
                        x: 36.0,
                        y: cursor_y,
                        width: 928.0,
                        height: mod_h,
                    },
                    &mut svg,
                );
                cursor_y += mod_h + gap;
            }
            line(&mut svg, 36.0, h - 46.0, 928.0, "#999", 1.5);
            text_styled(
                &mut svg,
                36.0,
                h - 16.0,
                22,
                false,
                "#444",
                "start",
                footer_text,
            );
        } else {
            text_styled(
                &mut svg,
                32.0,
                58.0,
                44,
                true,
                "#000",
                "start",
                &shortened(&s.config.title, 16),
            );
            text_right(&mut svg, 968.0, 56.0, 28, true, "#333", &s.date);
            line(&mut svg, 32.0, 78.0, 936.0, "#000", 3.5);
            let body_h = (h - 146.0).max(200.0);
            match modules.len() {
                1 => {
                    render_module(
                        modules[0],
                        s,
                        Rect {
                            x: 32.0,
                            y: 96.0,
                            width: 936.0,
                            height: body_h,
                        },
                        &mut svg,
                    );
                }
                2 => {
                    render_module(
                        modules[0],
                        s,
                        Rect {
                            x: 32.0,
                            y: 96.0,
                            width: 530.0,
                            height: body_h,
                        },
                        &mut svg,
                    );
                    render_module(
                        modules[1],
                        s,
                        Rect {
                            x: 594.0,
                            y: 96.0,
                            width: 374.0,
                            height: body_h,
                        },
                        &mut svg,
                    );
                }
                _ => {
                    render_module(
                        modules[0],
                        s,
                        Rect {
                            x: 32.0,
                            y: 96.0,
                            width: 510.0,
                            height: body_h,
                        },
                        &mut svg,
                    );
                    let r_gap = 22.0;
                    let r_avail = (body_h - r_gap).max(160.0);
                    let r_wants = [
                        module_want_height(modules[1], s, 88.0),
                        module_want_height(modules[2], s, 88.0),
                    ];
                    let r_heights = allocate_heights(&r_wants, r_avail, 160.0);
                    render_module(
                        modules[1],
                        s,
                        Rect {
                            x: 574.0,
                            y: 96.0,
                            width: 394.0,
                            height: r_heights[0],
                        },
                        &mut svg,
                    );
                    render_module(
                        modules[2],
                        s,
                        Rect {
                            x: 574.0,
                            y: 96.0 + r_heights[0] + r_gap,
                            width: 394.0,
                            height: r_heights[1],
                        },
                        &mut svg,
                    );
                }
            }
            line(&mut svg, 32.0, h - 38.0, 936.0, "#999", 1.0);
            text(&mut svg, 32.0, h - 14.0, 19, footer_text);
        }
        svg.push_str("</g></svg>");
        svg
    }
    pub fn png(&self, s: &Snapshot, width: u32, height: u32) -> Result<Vec<u8>> {
        let tree = usvg::Tree::from_str(&self.svg(s, width, height), &self.options)
            .map_err(|e| AppError::Internal(e.to_string()))?;
        let mut pixmap = tiny_skia::Pixmap::new(width, height)
            .ok_or_else(|| AppError::Internal("无法分配渲染位图".into()))?;
        pixmap.fill(tiny_skia::Color::WHITE);
        resvg::render(
            &tree,
            tiny_skia::Transform::identity(),
            &mut pixmap.as_mut(),
        );
        let gray: Vec<u8> = pixmap
            .data()
            .as_chunks::<4>()
            .0
            .iter()
            .map(|p| ((p[0] as u32 * 299 + p[1] as u32 * 587 + p[2] as u32 * 114) / 1000) as u8)
            .collect();
        let gray = dither_gray16(&gray, width as usize);
        let mut out = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut out, width, height);
            encoder.set_color(png::ColorType::Grayscale);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder
                .write_header()
                .map_err(|e| AppError::Internal(e.to_string()))?;
            writer
                .write_image_data(&gray)
                .map_err(|e| AppError::Internal(e.to_string()))?;
        }
        Ok(out)
    }
}

/// Floyd–Steinberg error diffusion into 16 gray levels, with O(width) error buffers.
pub fn dither_gray16(input: &[u8], width: usize) -> Vec<u8> {
    if width == 0 {
        return Vec::new();
    }
    let mut out = vec![0; input.len()];
    let mut current = vec![0.0f32; width + 2];
    let mut next = vec![0.0f32; width + 2];
    for (i, &value) in input.iter().enumerate() {
        let x = i % width + 1;
        let adjusted = (value as f32 + current[x]).clamp(0.0, 255.0);
        let quantized = (adjusted / 17.0).round() * 17.0;
        out[i] = quantized as u8;
        let error = adjusted - quantized;
        current[x + 1] += error * 7.0 / 16.0;
        next[x - 1] += error * 3.0 / 16.0;
        next[x] += error * 5.0 / 16.0;
        next[x + 1] += error / 16.0;
        if x == width {
            std::mem::swap(&mut current, &mut next);
            next.fill(0.0);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Chore, DisplayConfig, Ingredient, Meal};

    fn sample_snapshot() -> Snapshot {
        Snapshot {
            date: "2026-12-13".into(),
            config: DisplayConfig {
                title: "家的日常".into(),
                refresh_seconds: 900,
                expiring_days: 3,
                modules: vec!["ingredients".into(), "chores".into()],
            },
            ingredients: vec![
                Ingredient {
                    id: "1".into(),
                    name: "油麦菜".into(),
                    category: "vegetable".into(),
                    quantity: 1.0,
                    unit: "份".into(),
                    purchased_on: "2026-12-08".into(),
                    expires_on: "2026-12-11".into(),
                    location: "冷藏".into(),
                    version: 1,
                },
                Ingredient {
                    id: "2".into(),
                    name: "黑猪排".into(),
                    category: "protein".into(),
                    quantity: 500.0,
                    unit: "g".into(),
                    purchased_on: "2026-12-12".into(),
                    expires_on: "2026-12-15".into(),
                    location: "冷藏".into(),
                    version: 1,
                },
            ],
            chores: vec![
                Chore {
                    id: "c1".into(),
                    title: "遛菠萝".into(),
                    assignee: "张苗".into(),
                    due_on: "2026-12-12".into(),
                    completed: false,
                    version: 1,
                },
                Chore {
                    id: "c2".into(),
                    title: "给菠萝驱虫".into(),
                    assignee: "小黄".into(),
                    due_on: "2026-12-13".into(),
                    completed: false,
                    version: 1,
                },
            ],
            meals: vec![
                Meal {
                    id: "m1".into(),
                    meal_date: "2026-12-13".into(),
                    slot: "lunch".into(),
                    dishes: "蒜蓉西兰花 · 黑椒猪排".into(),
                    note: "少油少盐".into(),
                    version: 1,
                },
                Meal {
                    id: "m2".into(),
                    meal_date: "2026-12-13".into(),
                    slot: "dinner".into(),
                    dishes: "番茄鸡蛋面".into(),
                    note: "".into(),
                    version: 1,
                },
            ],
        }
    }

    #[test]
    fn diffusion_only_emits_16_levels_and_preserves_endpoints() {
        let out = dither_gray16(&(0..=255).collect::<Vec<_>>(), 16);
        assert!(out.iter().all(|v| v % 17 == 0));
        assert_eq!(dither_gray16(&[0, 255], 2), vec![0, 255]);
        assert!(dither_gray16(&[], 0).is_empty());
    }
    #[test]
    fn xml_is_escaped() {
        assert_eq!(escape("<&\"'>"), "&lt;&amp;&quot;&apos;&gt;");
    }
    #[test]
    fn portrait_uses_large_bold_typography_and_inverted_alert_badges() {
        let renderer = Renderer::new(None).unwrap();
        let svg = renderer.svg(&sample_snapshot(), 1072, 1448);
        assert!(svg.contains(r#"font-size="52""#));
        assert!(svg.contains(r#"font-size="38""#));
        assert!(svg.contains(r#"font-weight="700""#));
        assert!(svg.contains("已过期 · 请丢弃"));
        assert!(svg.contains("2 天内到期"));
        assert!(svg.contains("已逾期"));
        assert!(svg.contains("今天到期"));
        assert!(svg.contains(r##"fill="#000""##));
        assert!(svg.contains(r##"fill="#fff""##));
        assert!(svg.contains("原到期 2026-12-11"));
        assert!(svg.contains("到期 2026-12-15"));
    }
    #[test]
    fn landscape_renders_two_columns() {
        let renderer = Renderer::new(None).unwrap();
        let svg = renderer.svg(&sample_snapshot(), 1448, 1072);
        assert!(svg.contains(r#"font-size="44""#));
        assert!(svg.contains(r#"x="594""#));
        assert!(svg.contains("已过期 · 请丢弃"));
        assert!(svg.contains("已逾期"));
    }
    #[test]
    fn portrait_renders_all_three_modules_and_single_meal_module() {
        let renderer = Renderer::new(None).unwrap();
        let mut all = sample_snapshot();
        all.config.modules = vec!["ingredients".into(), "chores".into(), "meals".into()];
        let svg_all = renderer.svg(&all, 1072, 1448);
        assert!(svg_all.contains("冰箱食材"));
        assert!(svg_all.contains("家庭待办"));
        assert!(svg_all.contains("朴素一餐"));
        assert!(svg_all.contains("今日 · 午餐"));
        assert!(svg_all.contains("蒜蓉西兰花 · 黑椒猪排"));

        let mut meals_only = sample_snapshot();
        meals_only.config.modules = vec!["meals".into()];
        let svg_meals = renderer.svg(&meals_only, 1072, 1448);
        assert!(svg_meals.contains("朴素一餐"));
        assert!(svg_meals.contains("番茄鸡蛋面"));
        assert!(!svg_meals.contains("冰箱食材"));
        assert!(!svg_meals.contains("家庭待办"));
    }
}
