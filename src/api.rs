use crate::{
    AppState,
    error::{AppError, Result},
    models::*,
    state::hash,
};
use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::{get, put},
};
use serde_json::json;
use subtle::ConstantTimeEq;
use tower_http::{limit::RequestBodyLimitLayer, trace::TraceLayer};
use uuid::Uuid;

pub fn router(state: AppState) -> Router {
    let admin = Router::new()
        .route("/dashboard", get(dashboard))
        .route("/ingredients", get(ingredients).post(create_ingredient))
        .route(
            "/ingredients/{id}",
            put(update_ingredient).delete(delete_ingredient),
        )
        .route("/chores", get(chores).post(create_chore))
        .route("/chores/{id}", put(update_chore).delete(delete_chore))
        .route("/config", get(get_config).put(set_config))
        .route("/devices", get(devices).post(create_device))
        .route("/devices/{id}", axum::routing::delete(delete_device))
        .route(
            "/devices/{id}/config",
            put(device_config).delete(reset_device_config),
        )
        .route("/devices/{id}/frame", get(preview_frame))
        .route_layer(middleware::from_fn_with_state(state.clone(), admin_auth));
    Router::new()
        .route(
            "/",
            get(|| async { Html(include_str!("../web/index.html")) }),
        )
        .route(
            "/app.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
                    include_str!("../web/app.js"),
                )
            }),
        )
        .route(
            "/style.css",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/css; charset=utf-8")],
                    include_str!("../web/style.css"),
                )
            }),
        )
        .route("/favicon.ico", get(|| async { StatusCode::NO_CONTENT }))
        .route("/health", get(health))
        .route("/device/{id}/frame", get(device_frame))
        .nest("/api", admin)
        .layer(RequestBodyLimitLayer::new(32 * 1024))
        .layer(middleware::from_fn(security_headers))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

async fn security_headers(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    headers.insert("content-security-policy", HeaderValue::from_static(
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    ));
    response
}
fn bearer(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
}
fn matches_token(headers: &HeaderMap, expected_hash: &str) -> bool {
    bearer(headers)
        .is_some_and(|token| bool::from(hash(token).as_bytes().ct_eq(expected_hash.as_bytes())))
}
async fn admin_auth(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Result<Response> {
    if !matches_token(request.headers(), &state.admin_hash) {
        return Err(AppError::Unauthorized);
    }
    Ok(next.run(request).await)
}
async fn health(State(state): State<AppState>) -> Result<Json<serde_json::Value>> {
    sqlx::query("SELECT 1").execute(&state.pool).await?;
    Ok(Json(
        json!({"status":"ok","version":env!("CARGO_PKG_VERSION")}),
    ))
}
async fn dashboard(State(state): State<AppState>) -> Result<Json<Snapshot>> {
    Ok(Json(state.snapshot(None).await?))
}
async fn ingredients(State(state): State<AppState>) -> Result<Json<Vec<Ingredient>>> {
    Ok(Json(state.snapshot(None).await?.ingredients))
}
async fn chores(State(state): State<AppState>) -> Result<Json<Vec<Chore>>> {
    Ok(Json(state.snapshot(None).await?.chores))
}
async fn create_ingredient(
    State(state): State<AppState>,
    Json(input): Json<IngredientInput>,
) -> Result<impl IntoResponse> {
    input.validate()?;
    let id = Uuid::new_v4().to_string();
    let result = sqlx::query("INSERT INTO ingredients(id,household_id,name,category,quantity,unit,purchased_on,expires_on,location) SELECT ?,'home',?,?,?,?,?,?,? WHERE (SELECT count(*) FROM ingredients WHERE household_id='home') < 500")
        .bind(&id).bind(input.name.trim()).bind(&input.category).bind(input.quantity).bind(input.unit.trim())
        .bind(&input.purchased_on).bind(&input.expires_on).bind(input.location.trim()).execute(&state.pool).await?;
    if result.rows_affected() == 0 {
        return Err(AppError::Invalid(
            "最多保存 500 条食材，请清理旧记录".into(),
        ));
    }
    state.changed.notify_one();
    Ok((StatusCode::CREATED, Json(json!({"id":id,"version":1}))))
}
fn version(value: Option<i64>) -> Result<i64> {
    value
        .filter(|v| *v > 0)
        .ok_or_else(|| AppError::Invalid("修改操作需要当前 version".into()))
}
async fn update_ingredient(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(input): Json<IngredientInput>,
) -> Result<Json<serde_json::Value>> {
    input.validate()?;
    let v = version(input.version)?;
    let result = sqlx::query("UPDATE ingredients SET name=?,category=?,quantity=?,unit=?,purchased_on=?,expires_on=?,location=?,version=version+1 WHERE id=? AND household_id='home' AND version=?")
        .bind(input.name.trim()).bind(&input.category).bind(input.quantity).bind(input.unit.trim())
        .bind(&input.purchased_on).bind(&input.expires_on).bind(input.location.trim()).bind(&id).bind(v)
        .execute(&state.pool).await?;
    check_mutation(&state, "ingredients", &id, result.rows_affected()).await?;
    Ok(Json(json!({"id":id,"version":v+1})))
}
async fn delete_ingredient(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(v): Query<VersionQuery>,
) -> Result<StatusCode> {
    v.validate()?;
    let result =
        sqlx::query("DELETE FROM ingredients WHERE id=? AND household_id='home' AND version=?")
            .bind(&id)
            .bind(v.version)
            .execute(&state.pool)
            .await?;
    check_mutation(&state, "ingredients", &id, result.rows_affected()).await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn create_chore(
    State(state): State<AppState>,
    Json(input): Json<ChoreInput>,
) -> Result<impl IntoResponse> {
    input.validate()?;
    let id = Uuid::new_v4().to_string();
    let result = sqlx::query("INSERT INTO chores(id,household_id,title,assignee,due_on,completed) SELECT ?,'home',?,?,?,? WHERE (SELECT count(*) FROM chores WHERE household_id='home') < 500")
        .bind(&id).bind(input.title.trim()).bind(input.assignee.trim()).bind(&input.due_on).bind(input.completed)
        .execute(&state.pool).await?;
    if result.rows_affected() == 0 {
        return Err(AppError::Invalid(
            "最多保存 500 条待办，请清理旧记录".into(),
        ));
    }
    state.changed.notify_one();
    Ok((StatusCode::CREATED, Json(json!({"id":id,"version":1}))))
}
async fn update_chore(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(input): Json<ChoreInput>,
) -> Result<Json<serde_json::Value>> {
    input.validate()?;
    let v = version(input.version)?;
    let result = sqlx::query("UPDATE chores SET title=?,assignee=?,due_on=?,completed=?,version=version+1 WHERE id=? AND household_id='home' AND version=?")
        .bind(input.title.trim()).bind(input.assignee.trim()).bind(&input.due_on).bind(input.completed)
        .bind(&id).bind(v).execute(&state.pool).await?;
    check_mutation(&state, "chores", &id, result.rows_affected()).await?;
    Ok(Json(json!({"id":id,"version":v+1})))
}
async fn delete_chore(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(v): Query<VersionQuery>,
) -> Result<StatusCode> {
    v.validate()?;
    let result = sqlx::query("DELETE FROM chores WHERE id=? AND household_id='home' AND version=?")
        .bind(&id)
        .bind(v.version)
        .execute(&state.pool)
        .await?;
    check_mutation(&state, "chores", &id, result.rows_affected()).await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn check_mutation(state: &AppState, table: &str, id: &str, rows: u64) -> Result<()> {
    if rows == 0 {
        // table is only ever a literal chosen by handlers, never user input.
        let exists: i64 = sqlx::query_scalar(&format!(
            "SELECT count(*) FROM {table} WHERE id=? AND household_id='home'"
        ))
        .bind(id)
        .fetch_one(&state.pool)
        .await?;
        return Err(if exists == 0 {
            AppError::NotFound
        } else {
            AppError::Conflict
        });
    }
    state.changed.notify_one();
    Ok(())
}
async fn get_config(State(state): State<AppState>) -> Result<Json<DisplayConfig>> {
    Ok(Json(state.snapshot(None).await?.config))
}
async fn set_config(
    State(state): State<AppState>,
    Json(config): Json<DisplayConfig>,
) -> Result<Json<DisplayConfig>> {
    config.validate()?;
    sqlx::query("UPDATE households SET display_config=? WHERE id='home'")
        .bind(serde_json::to_string(&config).map_err(|e| AppError::Internal(e.to_string()))?)
        .execute(&state.pool)
        .await?;
    state.changed.notify_one();
    Ok(Json(config))
}
async fn devices(State(state): State<AppState>) -> Result<Json<Vec<Device>>> {
    Ok(Json(state.devices().await?))
}
async fn create_device(
    State(state): State<AppState>,
    Json(input): Json<DeviceInput>,
) -> Result<impl IntoResponse> {
    input.validate()?;
    let id = Uuid::new_v4().to_string();
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let result = sqlx::query("INSERT INTO devices(id,household_id,name,width,height,token_hash,created_at) SELECT ?,'home',?,?,?,?,? WHERE (SELECT count(*) FROM devices) < 8")
        .bind(&id).bind(input.name.trim()).bind(input.width).bind(input.height).bind(hash(&token))
        .bind(chrono::Utc::now().to_rfc3339()).execute(&state.pool).await?;
    if result.rows_affected() == 0 {
        return Err(AppError::Invalid("首版最多支持 8 台设备".into()));
    }
    state.changed.notify_one();
    Ok((
        StatusCode::CREATED,
        Json(json!({"id":id,"token":token,"frame_path":format!("/device/{id}/frame")})),
    ))
}
async fn delete_device(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    if sqlx::query("DELETE FROM devices WHERE id=? AND household_id='home'")
        .bind(&id)
        .execute(&state.pool)
        .await?
        .rows_affected()
        == 0
    {
        return Err(AppError::NotFound);
    }
    state.cache.lock().await.remove(&id);
    Ok(StatusCode::NO_CONTENT)
}
async fn device_config(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(config): Json<DisplayConfig>,
) -> Result<Json<DisplayConfig>> {
    config.validate()?;
    if sqlx::query("UPDATE devices SET config_override=? WHERE id=? AND household_id='home'")
        .bind(serde_json::to_string(&config).map_err(|e| AppError::Internal(e.to_string()))?)
        .bind(id)
        .execute(&state.pool)
        .await?
        .rows_affected()
        == 0
    {
        return Err(AppError::NotFound);
    }
    state.changed.notify_one();
    Ok(Json(config))
}
async fn reset_device_config(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode> {
    if sqlx::query("UPDATE devices SET config_override=NULL WHERE id=? AND household_id='home'")
        .bind(id)
        .execute(&state.pool)
        .await?
        .rows_affected()
        == 0
    {
        return Err(AppError::NotFound);
    }
    state.changed.notify_one();
    Ok(StatusCode::NO_CONTENT)
}
async fn preview_frame(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response> {
    let device = state.device(&id).await?;
    frame_response(&state, &device, &headers).await
}
async fn device_frame(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response> {
    let device = match state.device(&id).await {
        Ok(d) => d,
        Err(AppError::NotFound) => return Err(AppError::Unauthorized),
        Err(e) => return Err(e),
    };
    if !matches_token(&headers, &device.token_hash) {
        return Err(AppError::Unauthorized);
    }
    let response = frame_response(&state, &device, &headers).await?;
    sqlx::query("UPDATE devices SET last_seen=? WHERE id=?")
        .bind(chrono::Utc::now().to_rfc3339())
        .bind(id)
        .execute(&state.pool)
        .await?;
    Ok(response)
}
async fn frame_response(
    state: &AppState,
    device: &Device,
    headers: &HeaderMap,
) -> Result<Response> {
    let (frame, refresh) = state.frame(device).await?;
    let etag = format!("\"{}\"", hash(frame.png.as_slice()));
    let unchanged = headers
        .get_all(header::IF_NONE_MATCH)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(','))
        .map(str::trim)
        .any(|v| v == "*" || v.strip_prefix("W/").unwrap_or(v) == etag);
    let mut response = if unchanged {
        StatusCode::NOT_MODIFIED.into_response()
    } else {
        (
            [(header::CONTENT_TYPE, "image/png")],
            Body::from(frame.png.as_ref().clone()),
        )
            .into_response()
    };
    let h = response.headers_mut();
    h.insert(
        header::ETAG,
        HeaderValue::from_str(&etag).map_err(|e| AppError::Internal(e.to_string()))?,
    );
    h.insert("x-next-refresh-seconds", HeaderValue::from(refresh));
    Ok(response)
}
