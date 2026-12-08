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
    let _ = write!(
        svg,
        r#"<text x="{x}" y="{y}" font-size="{size}">{}</text>"#,
        escape(value)
    );
}
fn line(svg: &mut String, x: f32, y: f32, width: f32) {
    let _ = write!(
        svg,
        r##"<path d="M{x} {y}h{width}" stroke="#999" stroke-width="1"/>"##
    );
}
impl Widget for InventoryWidget {
    fn render(&self, s: &Snapshot, area: Rect, svg: &mut String) {
        let (x, y) = (area.x, area.y);
        text(
            svg,
            x,
            y + 28.0,
            28,
            &format!("冰箱食材 / {}", s.ingredients.len()),
        );
        line(svg, x, y + 45.0, area.width);
        let rows = ((area.height - 95.0) / 82.0).max(0.0) as usize;
        if s.ingredients.is_empty() {
            text(svg, x, y + 90.0, 22, "冰箱空空，记下新鲜食材吧");
        }
        for (i, item) in s.ingredients.iter().take(rows).enumerate() {
            let top = y + 85.0 + i as f32 * 82.0;
            let days = chrono::NaiveDate::parse_from_str(&item.expires_on, "%Y-%m-%d")
                .unwrap()
                .signed_duration_since(
                    chrono::NaiveDate::parse_from_str(&s.date, "%Y-%m-%d").unwrap(),
                )
                .num_days();
            let label = if days < 0 {
                "已过期 · 请丢弃".to_string()
            } else if days == 0 {
                "今日到期".into()
            } else if days <= s.config.expiring_days as i64 {
                format!("{days} 天内到期")
            } else {
                item.expires_on.clone()
            };
            text(
                svg,
                x,
                top,
                26,
                &shortened(
                    &format!("{}  {}{}", item.name, item.quantity, item.unit),
                    19,
                ),
            );
            text(
                svg,
                x,
                top + 30.0,
                19,
                &shortened(&format!("{} · {label}", item.location), 27),
            );
            line(svg, x, top + 44.0, area.width);
        }
        if s.ingredients.len() > rows {
            text(
                svg,
                x,
                y + area.height - 8.0,
                19,
                &format!("另有 {} 项，请在手机查看", s.ingredients.len() - rows),
            );
        }
    }
}
impl Widget for ChoresWidget {
    fn render(&self, s: &Snapshot, area: Rect, svg: &mut String) {
        let pending: Vec<_> = s.chores.iter().filter(|c| !c.completed).collect();
        let (x, y) = (area.x, area.y);
        text(
            svg,
            x,
            y + 28.0,
            28,
            &format!("家庭待办 / {}", pending.len()),
        );
        line(svg, x, y + 45.0, area.width);
        let rows = ((area.height - 95.0) / 82.0).max(0.0) as usize;
        if pending.is_empty() {
            text(svg, x, y + 90.0, 22, "都完成了，享受家的时光");
        }
        for (i, item) in pending.iter().take(rows).enumerate() {
            let top = y + 85.0 + i as f32 * 82.0;
            let status = if item.due_on < s.date {
                "逾期"
            } else if item.due_on == s.date {
                "今天"
            } else {
                &item.due_on
            };
            text(svg, x, top, 25, &shortened(&item.title, 13));
            text(
                svg,
                x,
                top + 30.0,
                19,
                &shortened(&format!("{} · {status}", item.assignee), 18),
            );
            line(svg, x, top + 44.0, area.width);
        }
        if pending.len() > rows {
            text(
                svg,
                x,
                y + area.height - 8.0,
                19,
                &format!("另有 {} 项待办", pending.len() - rows),
            );
        }
    }
}
impl Renderer {
    pub fn new(font: Option<&str>) -> Result<Self> {
        let mut options = usvg::Options::default();
        options.fontdb_mut().load_system_fonts();
        if let Some(path) = font {
            options
                .fontdb_mut()
                .load_font_file(path)
                .map_err(|e| AppError::Internal(format!("字体加载失败 {path}: {e}")))?;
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
        let mut svg = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 1000 {h}"><rect width="1000" height="{h}" fill="white"/><g fill="black" font-family="{}">"#,
            escape(&self.options.font_family)
        );
        text(&mut svg, 32.0, 54.0, 36, &shortened(&s.config.title, 18));
        text(&mut svg, 735.0, 54.0, 25, &s.date);
        line(&mut svg, 32.0, 77.0, 936.0);
        InventoryWidget.render(
            s,
            Rect {
                x: 32.0,
                y: 96.0,
                width: 550.0,
                height: h - 146.0,
            },
            &mut svg,
        );
        ChoresWidget.render(
            s,
            Rect {
                x: 622.0,
                y: 96.0,
                width: 346.0,
                height: h - 146.0,
            },
            &mut svg,
        );
        text(
            &mut svg,
            32.0,
            h - 15.0,
            16,
            "PAPERDUCK / 家的日常 · 过期食材请勿食用",
        );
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
}
