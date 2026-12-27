//! The password, the session cookie, and the limit on wrong guesses.

use std::{
    fs::OpenOptions,
    io::{self, Write},
    os::unix::fs::OpenOptionsExt,
    path::Path,
    time::Duration,
};

use argon2::{
    Argon2, PasswordHasher, PasswordVerifier,
    password_hash::{self, PasswordHashString, SaltString},
};
use axum::http::{HeaderMap, header};
use base64::{Engine, prelude::BASE64_URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use sha2::Sha256;
use tokio::{sync::Mutex, time::Instant};

use crate::state::now_s;

const SESSION_SECONDS: u64 = 30 * 86_400;
const KEY_BYTES: usize = 32;
/// Wrong guesses allowed in a row; one more is allowed each `GUESS_EVERY`.
const GUESSES: u32 = 5;
const GUESS_EVERY: Duration = Duration::from_secs(12);

pub fn hash_password(password: &str) -> password_hash::Result<String> {
    let salt = SaltString::encode_b64(&random::<16>())?;
    Ok(Argon2::default()
        .hash_password(password.as_bytes(), &salt)?
        .to_string())
}

fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).expect("the system provides randomness");
    bytes
}

#[derive(Debug, PartialEq)]
pub enum Refusal {
    Wrong,
    Throttled,
}

pub struct Auth {
    password: Option<PasswordHashString>,
    key: [u8; KEY_BYTES],
    /// When the guesses used so far will all have been given back.
    /// Held while a password is checked, so that one check runs at a time.
    guesses_restored: Mutex<Instant>,
}

impl Auth {
    /// `password_hash` is in PHC format, empty for no password.
    pub fn new(password_hash: &str, key_file: &Path) -> io::Result<Self> {
        let password = match password_hash {
            "" => None,
            hash => Some(
                PasswordHashString::new(hash)
                    .map_err(|e| io::Error::other(format!("OBS_PASSWORD_HASH: {e}")))?,
            ),
        };
        Ok(Self {
            password,
            key: load_key(key_file)?,
            guesses_restored: Mutex::new(Instant::now()),
        })
    }

    pub fn password_set(&self) -> bool {
        self.password.is_some()
    }

    /// The value of a new session cookie.
    pub async fn login(&self, password: &str) -> Result<String, Refusal> {
        let hash = self.password.as_ref().ok_or(Refusal::Wrong)?;
        let mut restored = self.guesses_restored.lock().await;
        let now = Instant::now();
        let after_this = (*restored).max(now) + GUESS_EVERY;
        if after_this > now + GUESS_EVERY * GUESSES {
            return Err(Refusal::Throttled);
        }
        tokio::task::block_in_place(|| {
            Argon2::default().verify_password(password.as_bytes(), &hash.password_hash())
        })
        .map_err(|_| {
            *restored = after_this;
            Refusal::Wrong
        })?;
        Ok(self.session(hash, now_s() + SESSION_SECONDS))
    }

    fn session(&self, hash: &PasswordHashString, expires_at: u64) -> String {
        let signature = self.signature(hash, expires_at).finalize().into_bytes();
        format!("{expires_at}.{}", BASE64_URL_SAFE_NO_PAD.encode(signature))
    }

    fn signature(&self, hash: &PasswordHashString, expires_at: u64) -> Hmac<Sha256> {
        Hmac::<Sha256>::new_from_slice(&self.key)
            .expect("HMAC takes a key of any length")
            .chain_update(expires_at.to_be_bytes())
            .chain_update(hash.as_str())
    }

    pub fn is_authenticated(&self, headers: &HeaderMap) -> bool {
        // Services on one hostname share a cookie jar, so the name can appear twice.
        headers
            .get_all(header::COOKIE)
            .iter()
            .filter_map(|cookies| cookies.to_str().ok())
            .flat_map(|cookies| cookies.split(';'))
            .filter_map(|cookie| cookie.trim().strip_prefix("obs_session="))
            .any(|session| self.accepts(session).is_some())
    }

    fn accepts(&self, session: &str) -> Option<()> {
        let (expires_at, signature) = session.split_once('.')?;
        let expires_at = expires_at.parse().ok().filter(|at| *at > now_s())?;
        let signature = BASE64_URL_SAFE_NO_PAD.decode(signature).ok()?;
        self.signature(self.password.as_ref()?, expires_at)
            .verify_slice(&signature)
            .ok()
    }
}

/// The `Set-Cookie` for a new session, or for ending one when `session` is `None`.
pub fn cookie(session: Option<&str>, request: &HeaderMap) -> String {
    let https = request
        .get("x-forwarded-proto")
        .is_some_and(|proto| proto.as_bytes().eq_ignore_ascii_case(b"https"));
    format!(
        "obs_session={}; HttpOnly; SameSite=Strict; Path=/; Max-Age={}{}",
        session.unwrap_or_default(),
        session.map_or(0, |_| SESSION_SECONDS),
        if https { "; Secure" } else { "" },
    )
}

fn load_key(path: &Path) -> io::Result<[u8; KEY_BYTES]> {
    match std::fs::read(path) {
        Ok(bytes) => {
            if let Ok(key) = bytes.try_into() {
                return Ok(key);
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    let key = random();
    let mut file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(&key)?;
    file.sync_all()?;
    Ok(key)
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    fn with_cookie(cookie: &str) -> HeaderMap {
        HeaderMap::from_iter([(header::COOKIE, cookie.parse().unwrap())])
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn sessions_are_bound_to_key_password_and_time() {
        let file = std::env::temp_dir().join(format!("observatory-key-{}", std::process::id()));
        let hash = hash_password("correct horse").unwrap();
        assert!(hash.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"));
        assert_ne!(hash, hash_password("correct horse").unwrap());

        let auth = Auth::new(&hash, &file).unwrap();
        let mode = std::fs::metadata(&file).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        let session = auth.login("correct horse").await.unwrap();
        let mine = with_cookie(&format!("obs_session=other; a=b; obs_session={session}"));
        assert!(auth.is_authenticated(&mine));
        assert!(Auth::new(&hash, &file).unwrap().is_authenticated(&mine));

        let rehashed = hash_password("correct horse").unwrap();
        assert!(!Auth::new(&rehashed, &file).unwrap().is_authenticated(&mine));
        assert!(!Auth::new("", &file).unwrap().is_authenticated(&mine));

        let (expiry, signature) = session.split_once('.').unwrap();
        let later = expiry.parse::<u64>().unwrap() + 1;
        for forged in [
            format!("{later}.{signature}"),
            format!("{expiry}."),
            format!("{expiry}.{}", &signature[..20]),
            expiry.to_owned(),
            String::new(),
        ] {
            assert!(auth.accepts(&forged).is_none(), "{forged}");
        }
        let stored = auth.password.as_ref().unwrap();
        assert!(auth.accepts(&auth.session(stored, now_s() + 5)).is_some());
        assert!(auth.accepts(&auth.session(stored, now_s())).is_none());

        std::fs::write(&file, "short").unwrap();
        assert!(!Auth::new(&hash, &file).unwrap().is_authenticated(&mine));
        assert_eq!(std::fs::read(&file).unwrap().len(), KEY_BYTES);
        std::fs::remove_file(&file).unwrap();
        assert!(Auth::new("plaintext", &file).is_err());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn wrong_guesses_run_out_and_come_back() {
        let file = std::env::temp_dir().join(format!("observatory-guess-{}", std::process::id()));
        let auth = Auth::new(&hash_password("right").unwrap(), &file).unwrap();
        std::fs::remove_file(&file).unwrap();
        for _ in 0..10 {
            assert!(auth.login("right").await.is_ok());
        }
        for _ in 0..GUESSES {
            assert_eq!(auth.login("wrong").await, Err(Refusal::Wrong));
        }
        assert_eq!(auth.login("right").await, Err(Refusal::Throttled));
        *auth.guesses_restored.lock().await -= GUESS_EVERY;
        assert!(auth.login("right").await.is_ok());
        assert_eq!(auth.login("wrong").await, Err(Refusal::Wrong));
        assert_eq!(auth.login("right").await, Err(Refusal::Throttled));
    }

    #[test]
    fn cookies_are_secure_only_over_https() {
        let forwarded = |proto: &str| {
            HeaderMap::from_iter([("x-forwarded-proto".parse().unwrap(), proto.parse().unwrap())])
        };
        let plain = "obs_session=v; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000";
        assert_eq!(cookie(Some("v"), &HeaderMap::new()), plain);
        assert_eq!(cookie(Some("v"), &forwarded("http")), plain);
        assert_eq!(
            cookie(Some("v"), &forwarded("https")),
            format!("{plain}; Secure")
        );
        assert_eq!(
            cookie(None, &HeaderMap::new()),
            "obs_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"
        );
    }
}
