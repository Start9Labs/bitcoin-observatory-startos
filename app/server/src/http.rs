//! The HTTP API and the built web app.

use std::{
    convert::Infallible,
    path::Path as FsPath,
    sync::{Arc, atomic::Ordering},
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{
        IntoResponse, Response, Sse,
        sse::{Event, KeepAlive},
    },
    routing::{any, get, post},
};
use futures_util::{Stream, stream};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::broadcast;
use tower_http::{
    compression::CompressionLayer,
    services::{ServeDir, ServeFile},
};

use crate::{
    address::Address,
    api::{Epochs, Network, Session},
    auth::{Refusal, cookie},
    detail,
    era::{self, EraError},
    indexer, mempool, search,
    state::{self, App, now_ms},
};

const IMMUTABLE: &str = "public, max-age=31536000, immutable";
const LOGIN_BYTES: usize = 4096;

pub fn router(app: Arc<App>, web_dir: &FsPath) -> Router {
    let web = ServeDir::new(web_dir).fallback(ServeFile::new(web_dir.join("index.html")));
    let gated = Router::new()
        .route("/api/search", get(find))
        .route("/api/block/{height}", get(block))
        .route("/api/tx/{txid}", get(transaction))
        .route("/api/address/{address}", get(address))
        .route("/api/era/{era}", get(era_detail))
        .route("/api/mempool", get(mempool_detail))
        .route("/api/network/{network}", get(network))
        .route("/api/peer/{id}", get(peer))
        .route("/api/snapshot", get(snapshot))
        .route("/api/stream", get(stream))
        .route("/api/addrs.bin", get(addrs))
        .route("/api/addr/{index}", get(addr))
        .route("/api/chain/{file}", get(chunk))
        .route("/api/epochs", get(epochs))
        .route("/api", any(not_found))
        .route("/api/{*rest}", any(not_found))
        .layer(middleware::from_fn_with_state(app.clone(), require_session));
    Router::new()
        .route("/api/session", get(session))
        .route(
            "/api/login",
            post(login).layer(DefaultBodyLimit::max(LOGIN_BYTES)),
        )
        .route("/api/logout", post(logout))
        .route("/api/health", get(health))
        .merge(gated)
        .fallback_service(
            Router::new()
                .fallback_service(web)
                .layer(middleware::from_fn(cache_web)),
        )
        .layer(CompressionLayer::new())
        .with_state(app)
}

async fn not_found() -> Response {
    (StatusCode::NOT_FOUND, Json(json!({ "error": "not found" }))).into_response()
}

async fn require_session(State(app): State<Arc<App>>, request: Request, next: Next) -> Response {
    if app.auth.is_authenticated(request.headers()) {
        next.run(request).await
    } else {
        refuse(StatusCode::UNAUTHORIZED, "unauthorized")
    }
}

fn refuse(status: StatusCode, error: &str) -> Response {
    (status, no_store(json!({ "error": error }))).into_response()
}

async fn session(State(app): State<Arc<App>>, headers: HeaderMap) -> Response {
    no_store(Session {
        authenticated: app.auth.is_authenticated(&headers),
        password_set: app.auth.password_set(),
    })
}

#[derive(Deserialize)]
struct Login {
    password: String,
}

async fn login(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    Json(login): Json<Login>,
) -> Response {
    match app.auth.login(&login.password).await {
        Ok(session) => set_cookie(cookie(Some(&session), &headers)),
        Err(Refusal::Wrong) => refuse(StatusCode::UNAUTHORIZED, "wrong password"),
        Err(Refusal::Throttled) => refuse(StatusCode::TOO_MANY_REQUESTS, "too many attempts"),
    }
}

async fn logout(headers: HeaderMap) -> Response {
    set_cookie(cookie(None, &headers))
}

fn set_cookie(cookie: String) -> Response {
    (StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie)]).into_response()
}

async fn health(State(app): State<Arc<App>>) -> Response {
    no_store(app.snapshot.read().unwrap().status.clone())
}

#[derive(Deserialize)]
struct Find {
    #[serde(default)]
    q: String,
}

async fn find(State(app): State<Arc<App>>, Query(find): Query<Find>) -> Response {
    no_store(search::search(&app, &find.q).await)
}

fn no_store(body: impl serde::Serialize) -> Response {
    ([(header::CACHE_CONTROL, "no-store")], Json(body)).into_response()
}

fn binary(body: axum::body::Bytes, cache: &'static str) -> Response {
    let headers = [
        (header::CONTENT_TYPE, "application/octet-stream"),
        (header::CACHE_CONTROL, cache),
    ];
    (headers, body).into_response()
}

async fn snapshot(State(app): State<Arc<App>>) -> Response {
    let mut snapshot = app.snapshot.read().unwrap().clone();
    snapshot.at_ms = now_ms();
    no_store(snapshot)
}

async fn addrs(State(app): State<Arc<App>>) -> Response {
    binary(app.addrs.read().unwrap().pack(), "no-cache")
}

async fn addr(State(app): State<Arc<App>>, Path(index): Path<String>) -> Response {
    let detail = index
        .parse()
        .ok()
        .and_then(|index| app.addrs.read().unwrap().detail(index));
    match detail {
        Some(detail) => no_store(detail),
        None => not_found().await,
    }
}

async fn block(State(app): State<Arc<App>>, Path(height): Path<String>) -> Response {
    match search::parse_height(&height) {
        Some(height) => found(app.paced(detail::block(&app, height)).await).await,
        None => not_found().await,
    }
}

async fn transaction(State(app): State<Arc<App>>, Path(txid): Path<String>) -> Response {
    if !search::is_hash(&txid) {
        return not_found().await;
    }
    let txid = txid.to_lowercase();
    found(app.paced(detail::transaction(&app, &txid)).await).await
}

async fn address(State(app): State<Arc<App>>, Path(address): Path<String>) -> Response {
    let address = Address::parse(&address).filter(|address| address.is_on(&app.chain_name()));
    let Some(address) = address else {
        return not_found().await;
    };
    found(indexer::look_up(&app, &address).await.map(Some)).await
}

async fn mempool_detail(State(app): State<Arc<App>>) -> Response {
    let detail = mempool::detail(&app).await;
    found(detail.as_deref().map(Some)).await
}

async fn era_detail(State(app): State<Arc<App>>, Path(era): Path<String>) -> Response {
    let Ok(era) = era.parse() else {
        return not_found().await;
    };
    match era::detail(&app, era).await {
        Ok(detail) => no_store(&*detail),
        Err(EraError::NotBegun) => not_found().await,
        Err(e @ EraError::NotCached) => refuse(StatusCode::SERVICE_UNAVAILABLE, &e.to_string()),
    }
}

async fn network(State(app): State<Arc<App>>, Path(network): Path<String>) -> Response {
    match Network::named(&network) {
        Some(network) => no_store(app.addrs.read().unwrap().network(network)),
        None => not_found().await,
    }
}

async fn found(lookup: Result<Option<impl serde::Serialize>, impl std::fmt::Display>) -> Response {
    match lookup {
        Ok(Some(detail)) => no_store(detail),
        Ok(None) => not_found().await,
        Err(e) => refuse(StatusCode::SERVICE_UNAVAILABLE, &e.to_string()),
    }
}

async fn peer(State(app): State<Arc<App>>, Path(id): Path<String>) -> Response {
    let detail = id.parse().ok().and_then(|id: i64| {
        let peers = app.peers.read().unwrap();
        peers.iter().find(|detail| detail.peer.id == id).cloned()
    });
    match detail {
        Some(detail) => no_store(detail),
        None => not_found().await,
    }
}

async fn chunk(State(app): State<Arc<App>>, Path(file): Path<String>) -> Response {
    let chunk = file
        .strip_suffix(".bin")
        .and_then(|n| n.parse().ok())
        .and_then(|n| app.chain.read().unwrap().chunk(n));
    match chunk {
        Some((body, settled)) => binary(body, if settled { IMMUTABLE } else { "no-cache" }),
        None => not_found().await,
    }
}

async fn epochs(State(app): State<Arc<App>>) -> Response {
    no_store(Epochs {
        difficulty: app.chain.read().unwrap().epochs(),
    })
}

struct Watcher {
    app: Arc<App>,
    events: broadcast::Receiver<state::Event>,
    stop: tokio::sync::watch::Receiver<bool>,
}

impl Drop for Watcher {
    fn drop(&mut self) {
        self.app.watchers.fetch_sub(1, Ordering::Relaxed);
    }
}

async fn stream(State(app): State<Arc<App>>) -> Response {
    let watcher = Watcher {
        events: app.events.subscribe(),
        stop: app.stop.subscribe(),
        app,
    };
    watcher.app.watchers.fetch_add(1, Ordering::Relaxed);
    watcher.app.wake.notify_one();
    (
        [(header::CACHE_CONTROL, "no-store")],
        Sse::new(events(watcher)).keep_alive(
            KeepAlive::new()
                .interval(Duration::from_secs(15))
                .text("keepalive"),
        ),
    )
        .into_response()
}

/// Ends when the client falls behind, so that it reconnects and reloads the snapshot.
fn events(watcher: Watcher) -> impl Stream<Item = Result<Event, Infallible>> {
    stream::unfold(watcher, |mut watcher| async {
        let event = tokio::select! {
            _ = watcher.stop.wait_for(|stop| *stop) => None,
            event = watcher.events.recv() => event.ok(),
        }?;
        let event = Event::default().event(event.name).data(event.data);
        Some((Ok(event), watcher))
    })
}

async fn cache_web(request: Request, next: Next) -> Response {
    let hashed = is_hashed(request.uri().path());
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    let html = headers
        .get(header::CONTENT_TYPE)
        .is_some_and(|kind| kind.as_bytes().starts_with(b"text/html"));
    if html {
        // An image build can give every version's index.html one modification time.
        headers.remove(header::LAST_MODIFIED);
    }
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(if hashed && !html {
            IMMUTABLE
        } else {
            "no-cache"
        }),
    );
    response
}

/// Angular's output hashing: `main-5XHWQ2KD.js`.
fn is_hashed(path: &str) -> bool {
    path.rsplit('/')
        .next()
        .and_then(|name| name.split_once('.')?.0.rsplit_once('-'))
        .is_some_and(|(_, hash)| {
            hash.len() == 8
                && hash.bytes().any(|b| b.is_ascii_uppercase())
                && hash
                    .bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        })
}
