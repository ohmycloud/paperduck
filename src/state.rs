use crate::{
    error::{AppError, Result},
    models::*,
    render::Renderer,
};
use chrono_tz::Tz;
use sha2::{Digest, Sha256};
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
};
use std::{collections::HashMap, str::FromStr, sync::Arc};
use tokio::sync::{Mutex, Notify, Semaphore, watch};

#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub admin_hash: String,
    pub timezone: Tz,
    pub renderer: Arc<Renderer>,
    pub cache: Arc<Mutex<HashMap<String, CachedFrame>>>,
    pub render_slots: Arc<Semaphore>,
    pub changed: Arc<Notify>,
    pub refresh_channels: Arc<Mutex<HashMap<String, watch::Sender<u64>>>>,
}
#[derive(Clone)]
pub struct CachedFrame {
    pub key: String,
    pub png: Arc<Vec<u8>>,
}
pub fn hash(value: impl AsRef<[u8]>) -> String {
    hex::encode(Sha256::digest(value.as_ref()))
}
impl AppState {
    pub async fn new(
        database_url: &str,
        token: &str,
        timezone: Tz,
        font: Option<&str>,
    ) -> Result<Self> {
        if token.len() < 32 {
            return Err(AppError::Invalid(
                "PAPERDUCK_ADMIN_TOKEN 至少需要 32 字节".into(),
            ));
        }
        let options = SqliteConnectOptions::from_str(database_url)?
            .create_if_missing(true)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(std::time::Duration::from_secs(5));
        let pool = SqlitePoolOptions::new()
            .max_connections(5)
            .connect_with(options)
            .await?;
        sqlx::migrate!()
            .run(&pool)
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?;
        Ok(Self {
            pool,
            admin_hash: hash(token),
            timezone,
            renderer: Arc::new(Renderer::new(font)?),
            cache: Default::default(),
            render_slots: Arc::new(Semaphore::new(2)),
            changed: Arc::new(Notify::new()),
            refresh_channels: Default::default(),
        })
    }
    pub async fn refresh_channel(&self, device_id: &str) -> watch::Sender<u64> {
        let mut channels = self.refresh_channels.lock().await;
        channels
            .entry(device_id.to_string())
            .or_insert_with(|| watch::channel(0u64).0)
            .clone()
    }
    pub async fn trigger_refresh(&self, device_id: &str) -> (u64, usize) {
        let tx = self.refresh_channel(device_id).await;
        let waiting = tx.receiver_count();
        let mut next = 0;
        tx.send_modify(|v| {
            *v = v.wrapping_add(1);
            next = *v;
        });
        (next, waiting)
    }
    pub async fn remove_device_state(&self, device_id: &str) {
        self.cache.lock().await.remove(device_id);
        self.refresh_channels.lock().await.remove(device_id);
    }
    pub async fn device(&self, id: &str) -> Result<Device> {
        sqlx::query_as("SELECT id,name,width,height,token_hash,config_override,last_seen,created_at FROM devices WHERE id=? AND household_id='home'")
            .bind(id).fetch_optional(&self.pool).await?.ok_or(AppError::NotFound)
    }
    pub async fn devices(&self) -> Result<Vec<Device>> {
        Ok(sqlx::query_as("SELECT id,name,width,height,token_hash,config_override,last_seen,created_at FROM devices WHERE household_id='home' ORDER BY created_at,id")
            .fetch_all(&self.pool).await?)
    }
    pub async fn snapshot(&self, device: Option<&Device>) -> Result<Snapshot> {
        let mut tx = self.pool.begin().await?;
        let config: String = match device.and_then(|d| d.config_override.clone()) {
            Some(config) => config,
            None => {
                sqlx::query_scalar("SELECT display_config FROM households WHERE id='home'")
                    .fetch_one(&mut *tx)
                    .await?
            }
        };
        let ingredients = sqlx::query_as("SELECT id,name,category,quantity,unit,purchased_on,expires_on,location,version FROM ingredients WHERE household_id='home' ORDER BY expires_on,name,id")
            .fetch_all(&mut *tx).await?;
        let chores = sqlx::query_as("SELECT id,title,assignee,due_on,completed,version FROM chores WHERE household_id='home' ORDER BY completed,due_on,id")
            .fetch_all(&mut *tx).await?;
        let meals = sqlx::query_as("SELECT id,meal_date,slot,dishes,note,version FROM meals WHERE household_id='home' ORDER BY meal_date,CASE slot WHEN 'breakfast' THEN 1 WHEN 'lunch' THEN 2 WHEN 'dinner' THEN 3 ELSE 4 END,id")
            .fetch_all(&mut *tx).await?;
        tx.commit().await?;
        Ok(Snapshot {
            date: chrono::Utc::now()
                .with_timezone(&self.timezone)
                .format("%Y-%m-%d")
                .to_string(),
            config: serde_json::from_str(&config).map_err(|e| AppError::Internal(e.to_string()))?,
            ingredients,
            chores,
            meals,
        })
    }
    pub async fn frame(&self, device: &Device) -> Result<(CachedFrame, u32)> {
        let snapshot = self.snapshot(Some(device)).await?;
        let refresh = snapshot.config.refresh_seconds;
        let key = hash(
            serde_json::to_vec(&(device.width, device.height, &snapshot))
                .map_err(|e| AppError::Internal(e.to_string()))?,
        );
        if let Some(frame) = self
            .cache
            .lock()
            .await
            .get(&device.id)
            .filter(|v| v.key == key)
            .cloned()
        {
            return Ok((frame, refresh));
        }
        let permit = self
            .render_slots
            .clone()
            .acquire_owned()
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?;
        let renderer = self.renderer.clone();
        let (w, h) = (device.width, device.height);
        let png = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            renderer.png(&snapshot, w, h)
        })
        .await
        .map_err(|e| AppError::Internal(e.to_string()))??;
        let frame = CachedFrame {
            key,
            png: Arc::new(png),
        };
        // Bound even the delete-during-render race: an in-flight render can finish
        // after its device has been removed, so device registration limits alone
        // do not guarantee a bounded cache.
        let mut cache = self.cache.lock().await;
        if cache.len() >= 8
            && !cache.contains_key(&device.id)
            && let Some(evicted) = cache.keys().next().cloned()
        {
            cache.remove(&evicted);
        }
        cache.insert(device.id.clone(), frame.clone());
        Ok((frame, refresh))
    }
    pub fn start_prerender(&self) -> tokio::task::JoinHandle<()> {
        let state = self.clone();
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(60));
            loop {
                tokio::select! { _ = state.changed.notified() => {}, _ = interval.tick() => {} }
                // Changes during rendering leave a notification for the next pass.
                match state.devices().await {
                    Ok(devices) => {
                        for device in devices {
                            if let Err(error) = state.frame(&device).await {
                                tracing::warn!(%error, device = %device.id, "prerender failed");
                            }
                        }
                    }
                    Err(error) => tracing::warn!(%error, "device scan failed"),
                }
            }
        })
    }
}
