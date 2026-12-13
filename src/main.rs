use paperduck::{AppState, router_with_web_app};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "paperduck=info,tower_http=info".into()),
        )
        .init();
    let token = std::env::var("PAPERDUCK_ADMIN_TOKEN")
        .map_err(|_| "请设置 PAPERDUCK_ADMIN_TOKEN（至少 32 个随机字符）；参考 .env.example")?;
    let timezone = std::env::var("PAPERDUCK_TIMEZONE")
        .unwrap_or_else(|_| "Asia/Shanghai".into())
        .parse()?;
    let database_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "sqlite://data/paperduck.sqlite?mode=rwc".into());
    if let Some(raw_path) = database_url.strip_prefix("sqlite://") {
        let file_path = raw_path.split('?').next().unwrap_or("");
        if !file_path.is_empty()
            && file_path != ":memory:"
            && let Some(parent) = std::path::Path::new(file_path).parent()
            && !parent.as_os_str().is_empty()
        {
            std::fs::create_dir_all(parent)?;
        }
    }
    let state = AppState::new(
        &database_url,
        &token,
        timezone,
        std::env::var("PAPERDUCK_FONT").ok().as_deref(),
    )
    .await?;
    let worker = state.start_prerender();
    let bind = std::env::var("PAPERDUCK_BIND").unwrap_or_else(|_| "127.0.0.1:3000".into());
    // Optional: the Native Shell web client (clients/app, `nsh package --target web`), served at /app/.
    let web_app_dir = match std::env::var_os("PAPERDUCK_APP_DIR").map(std::path::PathBuf::from) {
        Some(dir) if dir.join("index.html").is_file() => {
            tracing::info!(dir = %dir.display(), "serving the web client at /app/");
            Some(dir)
        }
        Some(dir) => {
            tracing::warn!(dir = %dir.display(), "PAPERDUCK_APP_DIR has no index.html; /app/ is disabled");
            None
        }
        None => None,
    };
    let listener = tokio::net::TcpListener::bind(&bind).await?;
    tracing::info!(%bind, "Paperduck started");
    axum::serve(listener, router_with_web_app(state.clone(), web_app_dir))
        .with_graceful_shutdown(async {
            #[cfg(unix)]
            {
                let mut term =
                    tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                        .expect("SIGTERM handler");
                tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
            }
            #[cfg(not(unix))]
            {
                let _ = tokio::signal::ctrl_c().await;
            }
        })
        .await?;
    worker.abort();
    state.pool.close().await;
    Ok(())
}
