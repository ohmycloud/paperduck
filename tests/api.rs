use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode},
};
use http_body_util::BodyExt;
use paperduck::{AppState, router};
use serde_json::{Value, json};
use tower::ServiceExt;

const TOKEN: &str = "test-admin-token-at-least-32-characters";
async fn setup() -> (Router, AppState, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let state = AppState::new(
        &format!("sqlite://{}", dir.path().join("test.sqlite").display()),
        TOKEN,
        chrono_tz::Asia::Shanghai,
        None,
    )
    .await
    .unwrap();
    (router(state.clone()), state, dir)
}
async fn call(
    app: &Router,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let mut req = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        req = req.header("Authorization", format!("Bearer {token}"));
    }
    if body.is_some() {
        req = req.header("Content-Type", "application/json");
    }
    let response = app
        .clone()
        .oneshot(
            req.body(Body::from(body.map(|v| v.to_string()).unwrap_or_default()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = response
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec();
    (status, headers, body)
}
fn ingredient() -> Value {
    json!({"name":"西兰花 <&>","category":"vegetable","quantity":2.0,"unit":"个","purchased_on":"2026-01-01","expires_on":"2026-01-03","location":"冷藏"})
}
async fn create_device(app: &Router) -> Value {
    let (status, _, body) = call(
        app,
        "POST",
        "/api/devices",
        Some(TOKEN),
        Some(json!({"name":"Kindle","width":1072,"height":1448})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    serde_json::from_slice(&body).unwrap()
}
#[tokio::test]
async fn authentication_validation_crud_and_optimistic_concurrency() {
    let (app, _, _dir) = setup().await;
    assert_eq!(
        call(&app, "GET", "/health", None, None).await.0,
        StatusCode::OK
    );
    assert_eq!(
        call(&app, "GET", "/api/dashboard", None, None).await.0,
        StatusCode::UNAUTHORIZED
    );
    let mut invalid = ingredient();
    invalid["quantity"] = json!(-1);
    assert_eq!(
        call(&app, "POST", "/api/ingredients", Some(TOKEN), Some(invalid))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let mut invalid = ingredient();
    invalid["expires_on"] = json!("2025-12-31");
    assert_eq!(
        call(&app, "POST", "/api/ingredients", Some(TOKEN), Some(invalid))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let mut invalid = ingredient();
    invalid["expires_on"] = json!("2026-02-30");
    assert_eq!(
        call(&app, "POST", "/api/ingredients", Some(TOKEN), Some(invalid))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let mut invalid = ingredient();
    invalid["category"] = json!("invented");
    assert_eq!(
        call(&app, "POST", "/api/ingredients", Some(TOKEN), Some(invalid))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let (status, _, body) = call(
        &app,
        "POST",
        "/api/ingredients",
        Some(TOKEN),
        Some(ingredient()),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let created: Value = serde_json::from_slice(&body).unwrap();
    let path = format!("/api/ingredients/{}", created["id"].as_str().unwrap());
    assert_eq!(
        call(&app, "PUT", &path, Some(TOKEN), Some(ingredient()))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let mut update = ingredient();
    update["version"] = json!(1);
    update["quantity"] = json!(3);
    assert_eq!(
        call(&app, "PUT", &path, Some(TOKEN), Some(update.clone()))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        call(&app, "PUT", &path, Some(TOKEN), Some(update)).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        call(
            &app,
            "DELETE",
            &format!("{path}?version=1"),
            Some(TOKEN),
            None
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        call(
            &app,
            "DELETE",
            &format!("{path}?version=2"),
            Some(TOKEN),
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        call(
            &app,
            "DELETE",
            &format!("{path}?version=2"),
            Some(TOKEN),
            None
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
}
#[tokio::test]
async fn chores_round_trip_and_persistence() {
    let (app, state, dir) = setup().await;
    let input = json!({"title":"浇花","assignee":"家人","due_on":"2026-01-02"});
    let (status, _, body) = call(
        &app,
        "POST",
        "/api/chores",
        Some(TOKEN),
        Some(input.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let created: Value = serde_json::from_slice(&body).unwrap();
    let mut update = input;
    update["completed"] = json!(true);
    update["version"] = json!(1);
    let path = format!("/api/chores/{}", created["id"].as_str().unwrap());
    assert_eq!(
        call(&app, "PUT", &path, Some(TOKEN), Some(update.clone()))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        call(&app, "PUT", &path, Some(TOKEN), Some(update)).await.0,
        StatusCode::CONFLICT
    );
    state.pool.close().await;
    let reopened = AppState::new(
        &format!("sqlite://{}", dir.path().join("test.sqlite").display()),
        TOKEN,
        chrono_tz::Asia::Shanghai,
        None,
    )
    .await
    .unwrap();
    let fresh = router(reopened);
    let (_, _, body) = call(&fresh, "GET", "/api/chores", Some(TOKEN), None).await;
    let rows: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(rows[0]["completed"], true);
    assert_eq!(rows[0]["version"], 2);
    assert_eq!(
        call(
            &fresh,
            "DELETE",
            &format!("{path}?version=2"),
            Some(TOKEN),
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
}
#[tokio::test]
async fn device_protocol_png_etag_authorization_and_config_inheritance() {
    let (app, state, _dir) = setup().await;
    assert_eq!(
        call(
            &app,
            "POST",
            "/api/devices",
            Some(TOKEN),
            Some(json!({"name":"too big","width":2000,"height":2000}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let device = create_device(&app).await;
    let id = device["id"].as_str().unwrap();
    let token = device["token"].as_str().unwrap();
    let path = device["frame_path"].as_str().unwrap();
    assert_eq!(
        call(&app, "GET", path, None, None).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        call(&app, "GET", path, Some(TOKEN), None).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        call(&app, "GET", "/api/ingredients", Some(token), None)
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    let (status, headers, png) = call(&app, "GET", path, Some(token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers["content-type"], "image/png");
    assert_eq!(headers["x-next-refresh-seconds"], "900");
    let decoder = png::Decoder::new(std::io::Cursor::new(&png));
    let mut reader = decoder.read_info().unwrap();
    let mut buffer = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buffer).unwrap();
    assert_eq!((info.width, info.height), (1072, 1448));
    assert_eq!(info.color_type, png::ColorType::Grayscale);
    assert!(buffer[..info.buffer_size()].iter().all(|v| v % 17 == 0));
    let etag = headers["etag"].to_str().unwrap();
    let req = Request::builder()
        .uri(path)
        .header("Authorization", format!("Bearer {token}"))
        .header("If-None-Match", format!("\"other\", W/{etag}"))
        .body(Body::empty())
        .unwrap();
    let response = app.clone().oneshot(req).await.unwrap();
    assert_eq!(response.status(), StatusCode::NOT_MODIFIED);
    assert_eq!(response.headers()["x-next-refresh-seconds"], "900");
    assert!(
        response
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .is_empty()
    );
    assert!(state.device(id).await.unwrap().last_seen.is_some());
    let (_, _, body) = call(&app, "GET", "/api/devices", Some(TOKEN), None).await;
    assert!(!String::from_utf8(body).unwrap().contains(token));

    // Changing polling cadence alone must not cause an unnecessary e-paper refresh.
    let cadence_only = json!({"title":"家的日常","refresh_seconds":600,"expiring_days":3});
    assert_eq!(
        call(&app, "PUT", "/api/config", Some(TOKEN), Some(cadence_only))
            .await
            .0,
        StatusCode::OK
    );
    let (_, cadence_headers, _) = call(&app, "GET", path, Some(token), None).await;
    assert_eq!(cadence_headers["etag"], headers["etag"]);
    assert_eq!(cadence_headers["x-next-refresh-seconds"], "600");

    let family = json!({"title":"家庭","refresh_seconds":600,"expiring_days":2});
    assert_eq!(
        call(
            &app,
            "PUT",
            "/api/config",
            Some(TOKEN),
            Some(family.clone())
        )
        .await
        .0,
        StatusCode::OK
    );
    let d = state.device(id).await.unwrap();
    assert_eq!(state.snapshot(Some(&d)).await.unwrap().config.title, "家庭");
    let own = json!({"title":"客厅","refresh_seconds":1200,"expiring_days":1});
    let config_path = format!("/api/devices/{id}/config");
    assert_eq!(
        call(&app, "PUT", &config_path, Some(TOKEN), Some(own))
            .await
            .0,
        StatusCode::OK
    );
    let d = state.device(id).await.unwrap();
    assert_eq!(state.snapshot(Some(&d)).await.unwrap().config.title, "客厅");
    assert_eq!(
        call(&app, "DELETE", &config_path, Some(TOKEN), None)
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    let d = state.device(id).await.unwrap();
    assert_eq!(state.snapshot(Some(&d)).await.unwrap().config.title, "家庭");

    let (_, before, _) = call(&app, "GET", path, Some(token), None).await;
    call(
        &app,
        "POST",
        "/api/ingredients",
        Some(TOKEN),
        Some(ingredient()),
    )
    .await;
    let (_, after, _) = call(&app, "GET", path, Some(token), None).await;
    assert_ne!(before["etag"], after["etag"]);
    assert_eq!(
        call(
            &app,
            "DELETE",
            &format!("/api/devices/{id}"),
            Some(TOKEN),
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        call(&app, "GET", path, Some(token), None).await.0,
        StatusCode::UNAUTHORIZED
    );
}
#[tokio::test]
async fn background_prerender_refreshes_cached_snapshots() {
    let (app, state, _dir) = setup().await;
    let device = create_device(&app).await;
    let id = device["id"].as_str().unwrap().to_owned();
    let worker = state.start_prerender();
    let wait_for_key = |previous: Option<String>| {
        let state = state.clone();
        let id = id.clone();
        async move {
            tokio::time::timeout(std::time::Duration::from_secs(10), async {
                loop {
                    let key = state.cache.lock().await.get(&id).map(|v| v.key.clone());
                    if let Some(key) = key.filter(|key| Some(key) != previous.as_ref()) {
                        break key;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                }
            })
            .await
            .unwrap()
        }
    };
    let first = wait_for_key(None).await;
    assert_eq!(
        call(
            &app,
            "POST",
            "/api/ingredients",
            Some(TOKEN),
            Some(ingredient())
        )
        .await
        .0,
        StatusCode::CREATED
    );
    let second = wait_for_key(Some(first.clone())).await;
    assert_ne!(first, second);
    worker.abort();
}

#[tokio::test]
async fn static_assets_and_body_limits() {
    let (app, _, _dir) = setup().await;
    for path in ["/", "/app.js", "/style.css"] {
        let (status, headers, body) = call(&app, "GET", path, None, None).await;
        assert_eq!(status, StatusCode::OK);
        assert!(!body.is_empty());
        assert_eq!(headers["x-content-type-options"], "nosniff");
        assert!(headers.contains_key("content-security-policy"));
    }
    let mut input = ingredient();
    input["name"] = json!("x".repeat(40000));
    assert_eq!(
        call(&app, "POST", "/api/ingredients", Some(TOKEN), Some(input))
            .await
            .0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
}

#[tokio::test]
async fn web_client_is_served_same_origin_under_app() {
    let (_, state, dir) = setup().await;
    let site = dir.path().join("site");
    std::fs::create_dir_all(&site).unwrap();
    std::fs::write(
        site.join("index.html"),
        "<!doctype html><title>Paperduck</title>",
    )
    .unwrap();
    std::fs::write(site.join("nsh.0123456789.wasm"), b"\0asm\x01\0\0\0").unwrap();
    std::fs::write(site.join("app.0123456789.js"), "export {}").unwrap();
    std::fs::write(site.join("app.0123456789.js.br"), b"br-bytes").unwrap();
    let app = paperduck::router_with_web_app(state, Some(site));

    let (status, headers, _) = call(&app, "GET", "/app", None, None).await;
    assert_eq!(status, StatusCode::PERMANENT_REDIRECT);
    assert_eq!(headers["location"], "/app/");

    let (status, headers, body) = call(&app, "GET", "/app/", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(String::from_utf8(body).unwrap().contains("Paperduck"));
    assert_eq!(headers["cache-control"], "no-cache");
    let csp = headers["content-security-policy"].to_str().unwrap();
    assert!(csp.contains("'wasm-unsafe-eval'") && csp.contains("connect-src 'self'"));

    let (status, headers, _) = call(&app, "GET", "/app/nsh.0123456789.wasm", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers["content-type"], "application/wasm");
    assert_eq!(
        headers["cache-control"],
        "public, max-age=31536000, immutable"
    );

    let response = app
        .clone()
        .oneshot(
            Request::get("/app/app.0123456789.js")
                .header("accept-encoding", "br")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.headers()["content-encoding"], "br");

    assert_eq!(
        call(&app, "GET", "/app/missing.js", None, None).await.0,
        StatusCode::NOT_FOUND
    );
    // The admin page keeps its strict policy, and the API still needs the token.
    let (_, headers, _) = call(&app, "GET", "/", None, None).await;
    assert!(
        !headers["content-security-policy"]
            .to_str()
            .unwrap()
            .contains("wasm")
    );
    assert_eq!(headers["cache-control"], "no-store");
    assert_eq!(
        call(&app, "GET", "/api/dashboard", None, None).await.0,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn web_client_route_is_absent_by_default() {
    let (app, _, _dir) = setup().await;
    assert_eq!(
        call(&app, "GET", "/app/", None, None).await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn meals_crud_optimistic_concurrency_and_module_selection() {
    let (app, _, _dir) = setup().await;
    let invalid = json!({"meal_date":"2026-12-21","slot":"midnight","dishes":"夜宵"});
    assert_eq!(
        call(&app, "POST", "/api/meals", Some(TOKEN), Some(invalid))
            .await
            .0,
        StatusCode::BAD_REQUEST
    );

    let input = json!({"meal_date":"2026-12-21","slot":"lunch","dishes":"蒜蓉西兰花 · 黑椒猪排","note":"少油少盐"});
    let (status, _, body) =
        call(&app, "POST", "/api/meals", Some(TOKEN), Some(input.clone())).await;
    assert_eq!(status, StatusCode::CREATED);
    let created: Value = serde_json::from_slice(&body).unwrap();
    let path = format!("/api/meals/{}", created["id"].as_str().unwrap());

    let mut update = input;
    update["dishes"] = json!("清炒油麦菜 · 杂粮饭");
    update["version"] = json!(1);
    assert_eq!(
        call(&app, "PUT", &path, Some(TOKEN), Some(update.clone()))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        call(&app, "PUT", &path, Some(TOKEN), Some(update)).await.0,
        StatusCode::CONFLICT
    );

    let (_, _, dash_body) = call(&app, "GET", "/api/dashboard", Some(TOKEN), None).await;
    let dash: Value = serde_json::from_slice(&dash_body).unwrap();
    assert_eq!(dash["meals"].as_array().unwrap().len(), 1);
    assert_eq!(dash["meals"][0]["dishes"], "清炒油麦菜 · 杂粮饭");

    // Empty or duplicate modules must be rejected; single module selection persists cleanly.
    assert_eq!(
        call(
            &app,
            "PUT",
            "/api/config",
            Some(TOKEN),
            Some(json!({"title":"家的日常","refresh_seconds":900,"expiring_days":3,"modules":[]}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        call(
            &app,
            "PUT",
            "/api/config",
            Some(TOKEN),
            Some(json!({"title":"朴素一餐","refresh_seconds":900,"expiring_days":3,"modules":["meals"]}))
        )
        .await
        .0,
        StatusCode::OK
    );
    let (_, _, cfg_body) = call(&app, "GET", "/api/config", Some(TOKEN), None).await;
    let cfg: Value = serde_json::from_slice(&cfg_body).unwrap();
    assert_eq!(cfg["modules"], json!(["meals"]));

    assert_eq!(
        call(
            &app,
            "DELETE",
            &format!("{path}?version=2"),
            Some(TOKEN),
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
}

#[tokio::test]
async fn manual_refresh_wakes_waiting_device_immediately() {
    let (app, _, _dir) = setup().await;
    let dev = create_device(&app).await;
    let dev_id = dev["id"].as_str().unwrap().to_string();
    let dev_token = dev["token"].as_str().unwrap().to_string();

    // Start a long-poll /wait request in the background.
    let wait_app = app.clone();
    let wait_path = format!("/device/{dev_id}/wait?timeout=30&since=0");
    let wait_token = dev_token.clone();
    let wait_task =
        tokio::spawn(
            async move { call(&wait_app, "GET", &wait_path, Some(&wait_token), None).await },
        );
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;

    // Trigger manual refresh from admin API.
    let (status, _, body) = call(
        &app,
        "POST",
        &format!("/api/devices/{dev_id}/refresh"),
        Some(TOKEN),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let res: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(res["nonce"], 1);
    assert_eq!(res["waiting"], 1);

    // Waiting device must wake immediately with 200 and updated x-refresh-nonce.
    let (w_status, w_headers, w_body) =
        tokio::time::timeout(std::time::Duration::from_secs(2), wait_task)
            .await
            .expect("wait did not wake promptly")
            .unwrap();
    assert_eq!(w_status, StatusCode::OK);
    assert_eq!(w_headers["x-refresh-nonce"], "1");
    let w_json: Value = serde_json::from_slice(&w_body).unwrap();
    assert_eq!(w_json["refresh"], true);
    assert_eq!(w_json["nonce"], 1);

    // A follow-up /wait with stale since=0 also wakes immediately without blocking.
    let (s2, h2, _) = call(
        &app,
        "GET",
        &format!("/device/{dev_id}/wait?timeout=30&since=0"),
        Some(&dev_token),
        None,
    )
    .await;
    assert_eq!(s2, StatusCode::OK);
    assert_eq!(h2["x-refresh-nonce"], "1");
}

#[tokio::test]
async fn bulk_clear_endpoints_remove_all_items_per_module() {
    let (app, _, _dir) = setup().await;
    assert_eq!(
        call(
            &app,
            "POST",
            "/api/ingredients",
            Some(TOKEN),
            Some(ingredient())
        )
        .await
        .0,
        StatusCode::CREATED
    );
    assert_eq!(
        call(
            &app,
            "POST",
            "/api/chores",
            Some(TOKEN),
            Some(json!({"title":"浇花","assignee":"她","due_on":"2026-12-21"}))
        )
        .await
        .0,
        StatusCode::CREATED
    );
    assert_eq!(
        call(
            &app,
            "POST",
            "/api/meals",
            Some(TOKEN),
            Some(json!({"meal_date":"2026-12-21","slot":"dinner","dishes":"清蒸鲈鱼"}))
        )
        .await
        .0,
        StatusCode::CREATED
    );

    for path in ["/api/ingredients", "/api/chores", "/api/meals"] {
        let (status, _, body) = call(&app, "DELETE", path, Some(TOKEN), None).await;
        assert_eq!(status, StatusCode::OK);
        let res: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(res["deleted"], 1);
    }
    let (_, _, dash_body) = call(&app, "GET", "/api/dashboard", Some(TOKEN), None).await;
    let dash: Value = serde_json::from_slice(&dash_body).unwrap();
    assert!(dash["ingredients"].as_array().unwrap().is_empty());
    assert!(dash["chores"].as_array().unwrap().is_empty());
    assert!(dash["meals"].as_array().unwrap().is_empty());
}
