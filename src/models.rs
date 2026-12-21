use crate::error::{AppError, Result};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

pub const ALL_MODULES: [&str; 3] = ["ingredients", "chores", "meals"];

pub fn default_modules() -> Vec<String> {
    ALL_MODULES.iter().map(|s| (*s).to_string()).collect()
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct DisplayConfig {
    pub title: String,
    pub refresh_seconds: u32,
    pub expiring_days: u32,
    #[serde(default = "default_modules")]
    pub modules: Vec<String>,
}
impl DisplayConfig {
    pub fn validate(&self) -> Result<()> {
        text(&self.title, "标题", 32)?;
        if !(60..=86400).contains(&self.refresh_seconds) || self.expiring_days > 14 {
            return Err(AppError::Invalid(
                "刷新间隔须为 60–86400 秒，临期天数须为 0–14".into(),
            ));
        }
        if self.modules.is_empty() || self.modules.len() > ALL_MODULES.len() {
            return Err(AppError::Invalid("至少选择一个看板显示模块".into()));
        }
        let mut seen = std::collections::HashSet::new();
        for m in &self.modules {
            if !ALL_MODULES.contains(&m.as_str()) || !seen.insert(m.as_str()) {
                return Err(AppError::Invalid(
                    "显示模块仅支持 ingredients、chores、meals 且不可重复".into(),
                ));
            }
        }
        Ok(())
    }
}

pub fn text(value: &str, field: &str, max: usize) -> Result<()> {
    if value.trim().is_empty() || value.chars().count() > max || value.chars().any(char::is_control)
    {
        return Err(AppError::Invalid(format!(
            "{field}不能为空、含控制字符或超过 {max} 字"
        )));
    }
    Ok(())
}
pub fn date(value: &str) -> Result<NaiveDate> {
    let parsed = NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|_| AppError::Invalid("日期须为有效的 YYYY-MM-DD".into()))?;
    if parsed.format("%Y-%m-%d").to_string() != value
        || !(2000..=2100).contains(&chrono::Datelike::year(&parsed))
    {
        return Err(AppError::Invalid(
            "日期须为 2000–2100 年的 YYYY-MM-DD".into(),
        ));
    }
    Ok(parsed)
}

#[derive(Clone, Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct Ingredient {
    pub id: String,
    pub name: String,
    pub category: String,
    pub quantity: f64,
    pub unit: String,
    pub purchased_on: String,
    pub expires_on: String,
    pub location: String,
    pub version: i64,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IngredientInput {
    pub name: String,
    pub category: String,
    pub quantity: f64,
    pub unit: String,
    pub purchased_on: String,
    pub expires_on: String,
    pub location: String,
    pub version: Option<i64>,
}
impl IngredientInput {
    pub fn validate(&self) -> Result<()> {
        text(&self.name, "食材名称", 40)?;
        text(&self.unit, "单位", 8)?;
        text(&self.location, "存放位置", 20)?;
        if ![
            "grain",
            "protein",
            "vegetable",
            "fruit",
            "dairy",
            "oil",
            "other",
        ]
        .contains(&self.category.as_str())
        {
            return Err(AppError::Invalid("未知食材分类".into()));
        }
        if !self.quantity.is_finite() || self.quantity <= 0.0 || self.quantity > 1_000_000.0 {
            return Err(AppError::Invalid("数量须大于 0 且不超过 1000000".into()));
        }
        if date(&self.expires_on)? < date(&self.purchased_on)? {
            return Err(AppError::Invalid("到期日不能早于购入日".into()));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct Chore {
    pub id: String,
    pub title: String,
    pub assignee: String,
    pub due_on: String,
    pub completed: bool,
    pub version: i64,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChoreInput {
    pub title: String,
    pub assignee: String,
    pub due_on: String,
    #[serde(default)]
    pub completed: bool,
    pub version: Option<i64>,
}
impl ChoreInput {
    pub fn validate(&self) -> Result<()> {
        text(&self.title, "待办标题", 60)?;
        text(&self.assignee, "负责人", 20)?;
        date(&self.due_on)?;
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, sqlx::FromRow)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    #[serde(skip)]
    pub token_hash: String,
    pub config_override: Option<String>,
    pub last_seen: Option<String>,
    pub created_at: String,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeviceInput {
    pub name: String,
    pub width: u32,
    pub height: u32,
}
impl DeviceInput {
    pub fn validate(&self) -> Result<()> {
        text(&self.name, "设备名称", 40)?;
        if !(480..=2000).contains(&self.width)
            || !(480..=2000).contains(&self.height)
            || self.width as u64 * self.height as u64 > 3_000_000
            || self.width as u64 > self.height as u64 * 2
            || self.height as u64 > self.width as u64 * 2
        {
            return Err(AppError::Invalid(
                "分辨率每边须为 480–2000、总像素不超过 300 万，长宽比不超过 2:1".into(),
            ));
        }
        Ok(())
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VersionQuery {
    pub version: i64,
}
impl VersionQuery {
    pub fn validate(&self) -> Result<()> {
        if self.version <= 0 {
            return Err(AppError::Invalid("version 须为正整数".into()));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct Meal {
    pub id: String,
    pub meal_date: String,
    pub slot: String,
    pub dishes: String,
    pub note: String,
    pub version: i64,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MealInput {
    pub meal_date: String,
    pub slot: String,
    pub dishes: String,
    #[serde(default)]
    pub note: String,
    pub version: Option<i64>,
}
impl MealInput {
    pub fn validate(&self) -> Result<()> {
        date(&self.meal_date)?;
        if !["breakfast", "lunch", "dinner", "snack"].contains(&self.slot.as_str()) {
            return Err(AppError::Invalid(
                "餐次须为 breakfast、lunch、dinner 或 snack".into(),
            ));
        }
        text(&self.dishes, "菜品内容", 80)?;
        if self.note.chars().count() > 60 || self.note.chars().any(char::is_control) {
            return Err(AppError::Invalid("备注不能含控制字符或超过 60 字".into()));
        }
        Ok(())
    }
}

#[derive(Clone, Serialize)]
pub struct Snapshot {
    pub date: String,
    pub config: DisplayConfig,
    pub ingredients: Vec<Ingredient>,
    pub chores: Vec<Chore>,
    pub meals: Vec<Meal>,
}
