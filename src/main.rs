use paperduck::{AppState, router};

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
    std::fs::create_dir_all("data")?;
    let state = AppState::new(
        &std::env::var("DATABASE_URL")
            .unwrap_or_else(|_| "sqlite://data/paperduck.sqlite?mode=rwc".into()),
        &token,
        timezone,
        std::env::var("PAPERDUCK_FONT").ok().as_deref(),
    )
    .await?;
    let worker = state.start_prerender();
    let bind = std::env::var("PAPERDUCK_BIND").unwrap_or_else(|_| "127.0.0.1:3000".into());
    let listener = tokio::net::TcpListener::bind(&bind).await?;
    tracing::info!(%bind, "Paperduck started");
    axum::serve(listener, router(state.clone()))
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
