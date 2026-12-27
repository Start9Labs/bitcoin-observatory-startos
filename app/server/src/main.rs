mod address;
mod addrs;
mod api;
mod auth;
mod chain;
mod detail;
mod era;
mod http;
mod indexer;
mod mempool;
mod node;
mod poller;
mod rpc;
mod search;
mod state;
#[cfg(test)]
mod tests;

use std::{env, error::Error, path::PathBuf, sync::Arc, time::Duration};

use tokio::{
    net::TcpListener,
    signal::unix::{SignalKind, signal},
};

fn var(name: &str, default: &str) -> String {
    env::var(name)
        .ok()
        .filter(|value| !value.is_empty())
        .unwrap_or(default.into())
}

fn main() {
    let result = match env::args().nth(1).as_deref() {
        None => serve(),
        Some("hash-password") => print_password_hash(),
        Some(other) => Err(format!("unknown command: {other}").into()),
    };
    if let Err(e) = result {
        eprintln!("{e}");
        std::process::exit(1);
    }
}

fn print_password_hash() -> Result<(), Box<dyn Error>> {
    let password = match env::var("OBS_PASSWORD") {
        Err(env::VarError::NotPresent) => std::io::stdin()
            .lines()
            .next()
            .transpose()?
            .unwrap_or_default(),
        password => password?,
    };
    if password.is_empty() {
        return Err("the password is empty".into());
    }
    println!(
        "{}",
        auth::hash_password(&password).map_err(|e| e.to_string())?
    );
    Ok(())
}

#[tokio::main(worker_threads = 2)]
async fn serve() -> Result<(), Box<dyn Error>> {
    let data_dir = PathBuf::from(var("OBS_DATA_DIR", "/data"));
    let history_file = data_dir.join("history.json");
    let url = match var("OBS_RPC_URL", "").as_str() {
        "" => None,
        url => Some(url.parse()?),
    };
    let rpc = rpc::Rpc::new(url, var("OBS_RPC_COOKIE_FILE", "").into());

    let (store, cache) = chain::Store::open(&data_dir.join("chain"))?;
    let auth = auth::Auth::new(&var("OBS_PASSWORD_HASH", ""), &data_dir.join("session.key"))?;
    let indexer = match var("OBS_ELECTRUM_ADDR", "") {
        server if server.is_empty() => None,
        server => Some(indexer::Indexer::new(server)),
    };
    let history = state::load_history(&history_file);
    let app = Arc::new(state::App::new(auth, rpc, indexer, history, cache));
    let listener = TcpListener::bind(var("OBS_LISTEN", "[::]:8080")).await?;
    eprintln!("listening on {}", listener.local_addr()?);

    tokio::spawn(chain::follow(app.clone(), store));
    tokio::spawn(addrs::follow(app.clone()));
    tokio::spawn(indexer::follow(app.clone()));
    tokio::spawn(poller::Poller::new(app.clone(), history_file.clone()).run());

    let router = http::router(app.clone(), &PathBuf::from(var("OBS_WEB_DIR", "/web")));
    let mut stopping = app.stop.subscribe();
    let server = axum::serve(listener, router).with_graceful_shutdown(async move {
        let _ = stopping.wait_for(|stop| *stop).await;
    });
    let server = tokio::spawn(server.into_future());

    let mut terminate = signal(SignalKind::terminate())?;
    tokio::select! {
        _ = terminate.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
    app.stop.send_replace(true);
    let _ = tokio::time::timeout(Duration::from_secs(3), server).await;
    poller::save_history(&app, &history_file);
    Ok(())
}
