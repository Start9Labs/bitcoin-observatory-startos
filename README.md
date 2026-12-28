<p align="center">
  <img src="icon.svg" alt="Start9 Bitcoin UI Logo" width="21%">
</p>

# Start9 Bitcoin UI on StartOS

> Everything not listed in this document should behave the same as upstream
> Start9 Bitcoin UI. If a feature, setting, or behavior is not mentioned here,
> the upstream documentation is accurate and fully applicable — see the
> Documentation section of `instructions.md` for links.

[Start9 Bitcoin UI](https://github.com/Start9Labs/start9-bitcoin-ui) shows a Bitcoin node as a live dashboard and a 3D scene. It only reads the node. This package runs the upstream image unmodified and adds what the image cannot do for itself: an action that generates the password and keeps only its hash, the connection to the Bitcoin node on the same server and its RPC cookie, an optional dependency on Fulcrum for looking up addresses, a switch for public mode, and health checks.

- **Upstream repo:** <https://github.com/Start9Labs/start9-bitcoin-ui>
- **Wrapper repo:** <https://github.com/Start9Labs/start9-bitcoin-ui-startos>

---

## Table of Contents

- [Image and Container Runtime](#image-and-container-runtime)
- [Volume and Data Layout](#volume-and-data-layout)
- [File Models](#file-models)
- [Dependencies](#dependencies)
- [Network Access and Interfaces](#network-access-and-interfaces)
- [Installation and First-Run Flow](#installation-and-first-run-flow)
- [Actions](#actions)
- [Tasks](#tasks)
- [Health Checks](#health-checks)
- [Backups and Restore](#backups-and-restore)
- [Limitations and Differences](#limitations-and-differences)
- [Quick Reference for AI Consumers](#quick-reference-for-ai-consumers)

---

## Image and Container Runtime

One upstream image, unmodified, running its own entrypoint.

| Property      | Value                                                  |
| ------------- | ------------------------------------------------------ |
| Image         | `ghcr.io/start9labs/start9-bitcoin-ui`                 |
| Architectures | x86_64, aarch64                                        |
| Entrypoint    | Upstream's, via `sdk.useEntrypoint()`; nothing changed |

| Subcontainer    | Purpose                                                            |
| --------------- | ------------------------------------------------------------------ |
| `bitcoin-ui`    | The server                                                         |
| `hash-password` | Temporary: **Set Password** runs `/bitcoin-ui hash-password` in it |

The image holds no shell, so `start-cli package attach` has none to open.

## Volume and Data Layout

The package has two volumes, and reads one that belongs to Bitcoin.

| Volume             | Mounted at     | Holds                                                                                                                                                                               |
| ------------------ | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main`             | `/data`        | The application's data: `history.json`, the last day of charted samples, and `chain/`, a cache of block times and transaction counts. The key that signs login sessions is here too |
| `startos`          | not mounted    | `store.json`, the hash of the web interface password, and whether address lookup and public access are on                                                                           |
| Bitcoin's `public` | `/mnt/bitcoin` | Read-only: the RPC cookie Bitcoin publishes for the services that depend on it. Bitcoin's own data stays out                                                                        |

## File Models

The package keeps one file of its own.

- **`store.json`** (JSON, `startos` volume) holds three values. A hand edit to any of them survives, and the service restarts to follow it.
  - `addressIndexer` is `fulcrum` while address lookup is enabled and `off` otherwise. It starts `off`, and any other value counts as `off`. **Enable Address Lookup** and **Disable Address Lookup** write it.
  - `passwordHash` is the Argon2id hash of the web interface password. The password itself is stored nowhere. Only **Set Password** writes it. Removing the value brings back the **Set Password** task, which stops the service until it is done, unless public access is on.
  - `publicAccess` is `true` while public access is on, and starts `false`. **Enable Public Access** and **Disable Public Access** write it.

The server itself reads no configuration file. The package sets these environment variables on every start; what each one means is in the Configuration section of the upstream README.

| Variable                         | Value                                                                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `BITCOIN_UI_LISTEN`              | Port 8080 on every address, IPv4 and IPv6                                                                                           |
| `BITCOIN_UI_PUBLIC`              | `true` while public access is on. Not set otherwise                                                                                 |
| `BITCOIN_UI_TRUSTED_PROXY`       | The address StartOS's proxy connects from, while public access is on, so that each visitor is limited separately. Not set otherwise |
| `BITCOIN_UI_PASSWORD_HASH`       | `passwordHash` from `store.json`. Not set while there is none                                                                       |
| `BITCOIN_UI_PASSWORD_HELP`       | A sentence pointing at **Set Password**, in the server's language                                                                   |
| `BITCOIN_UI_ELECTRUM_ADDR`       | Fulcrum's address on this server. Not set while address lookup is off or Fulcrum is not installed                                   |
| `BITCOIN_UI_ADDRESS_LOOKUP_HELP` | Localized guidance to enable address lookup or check that Fulcrum is installed and running                                          |
| `BITCOIN_UI_RPC_URL`             | Bitcoin's RPC address on this server. Not set while Bitcoin has no address to give                                                  |
| `BITCOIN_UI_RPC_COOKIE_FILE`     | The RPC cookie in `/mnt/bitcoin`                                                                                                    |

The service restarts by itself when a value in `store.json` changes, and when the address of Bitcoin or, with address lookup on, of Fulcrum does, as when one is installed or removed.

## Dependencies

Bitcoin is always required. Fulcrum is required only while address lookup is on.

- **Bitcoin** (`bitcoind`), any flavor that publishes its RPC cookie on a `public` volume. It must be running and pass its `bitcoind` health check; it does not have to be synced. The package uses it for everything it shows, and mounts its `public` volume read-only.
- **Fulcrum** (`fulcrum`), while address lookup is on. It must be running and pass its `sync-progress` health check, because it cannot answer before its index is built. The package mounts nothing from it.

A missing, stopped or syncing Fulcrum only stops address lookups. If lookup is enabled but Fulcrum has no bridge address, the search box asks the user to check that Fulcrum is installed and running. If lookup is disabled, it points to **Enable Address Lookup**. Everything else on the page keeps working.

Lookups go from the application to Fulcrum over the server's internal network, and nowhere else.

Without Bitcoin installed, the web interface still runs and the **Bitcoin Connection** check says what is missing. With a Bitcoin too old to have the `public` volume, the web interface does not run at all, and **Bitcoin Connection** asks for Bitcoin to be updated; the service starts normally once it is.

## Network Access and Interfaces

One interface, serving the web app and its API on the same port.

| Interface     | Id   | Type | Port | Protocol | Purpose                                    |
| ------------- | ---- | ---- | ---- | -------- | ------------------------------------------ |
| Web Interface | `ui` | `ui` | 8080 | HTTP     | The dashboard, the 3D scene and `/api/...` |

Upstream's own login gates the page: a password, with no username. StartOS adds no login of its own in front of it, and other services on the server are asked for the password like anyone else. `/api/health`, which the **Bitcoin Connection** check reads, needs none.

With public access on there is no login at all, for visitors and other services alike, and everyone sees exactly what a logged-in user sees: the node's version, the addresses it advertises, and its peers and their addresses included. Upstream limits lookups and streams by visitor address; visitors sharing an address share the limit. The description of the interface then says that public access is on. The action does not bind or publish any additional addresses.

## Installation and First-Run Flow

There is no setup wizard and no default password. A fresh install asks the user to run **Set Password**, and does not start until they have. Turning on public access instead also lets it start, since no password is then needed. It also suggests **Enable Address Lookup**, which can be ignored.

The first connection to Bitcoin fills the cache in `chain/` from Bitcoin, in the background.

## Actions

Actions work while the service is started or stopped. A settings change restarts a running service. The saved setting selects which action in each Enable/Disable pair is shown. A confirmation sets the named state even if the setting has changed since the confirmation opened.

- **Set Password** (`set-password`): for a fresh install, and for a password that was lost or leaked. It generates a random password, stores its hash in `store.json` and returns the password, which cannot be shown again. It takes a few seconds. Every run makes another new password and ends every session. With public access on, the password is stored but not asked for.
- **Enable Address Lookup** (`enable-address-lookup`) / **Disable Address Lookup** (`disable-address-lookup`): add or remove the Fulcrum dependency. Enabling does not install Fulcrum: StartOS lists it as missing until the user installs it. Logins are kept.
- **Enable Public Access** (`enable-public-access`) / **Disable Public Access** (`disable-public-access`): show the dashboard without a password or require sign-in again. A Disable Public Access request never removes the password requirement. The password is kept while public access is on and works again afterwards. Disabling with no stored password stops the service until **Set Password** is run.

## Tasks

Two tasks.

- **Set Password**, critical: raised whenever `store.json` holds no password hash and public access is off, which is the case after a fresh install. The service cannot start until it is cleared, by running the action or by turning on public access. It comes back if the hash is removed, or if public access is turned off before a password was ever set. A restored service has the settings it was backed up with, so it is asked only if it was before.
- **Enable Address Lookup**, optional: raised once, on a fresh install, to tell the user that the feature exists and that it needs Fulcrum. It never holds up the service. Running the action clears it, as does address lookup being turned on in any other way, and the user can dismiss it. It does not come back after that, nor after an update, a restore or a restart, even if address lookup is turned off again.

## Health Checks

Two checks.

- **Web Interface** (`bitcoin-ui`): the application is listening on its port. A failure that lasts beyond the first seconds means the process is not staying up; read the service logs.
- **Bitcoin Connection** (`bitcoin`): what the application reports about the node, from its own `/api/health`, once the web interface is up. The message is the application's, or Bitcoin's own startup text.
  - _Starting_: the node is absent, starting or warming up. It clears by itself when Bitcoin is ready.
  - _Failure_: the node is there but cannot be used, or the application is not answering. Check that Bitcoin is running and healthy, then restart this service. "Update Bitcoin so Start9 Bitcoin UI can connect to it" means the installed Bitcoin is too old.

A node that is still syncing is a success.

## Backups and Restore

Both volumes are copied, `startos` whole and `main` without `chain/`. That cache is left out because the application rebuilds it from Bitcoin.

A restored service keeps its password, its address lookup and public access settings, and its charted history. A service backed up with public access on is public again once restored. It needs Bitcoin installed, and Fulcrum if address lookup is on, and refills the chain cache in the background.

## Limitations and Differences

1. The password is always a random one. Upstream accepts any password; here the user cannot choose it.
2. The node is the Bitcoin service on the same server, and addresses are looked up through Fulcrum on the same server. Neither can be pointed elsewhere, and upstream's RPC username and password settings are not available.

---

## Quick Reference for AI Consumers

```yaml
package_id: start9-bitcoin-ui
image: ghcr.io/start9labs/start9-bitcoin-ui
architectures: [x86_64, aarch64]
subcontainers: [bitcoin-ui, hash-password]
volumes:
  main: /data
  startos: not mounted
file_models:
  - store.json
startos_managed_env_vars:
  - BITCOIN_UI_LISTEN
  - BITCOIN_UI_PUBLIC
  - BITCOIN_UI_TRUSTED_PROXY
  - BITCOIN_UI_PASSWORD_HASH
  - BITCOIN_UI_PASSWORD_HELP
  - BITCOIN_UI_ELECTRUM_ADDR
  - BITCOIN_UI_ADDRESS_LOOKUP_HELP
  - BITCOIN_UI_RPC_URL
  - BITCOIN_UI_RPC_COOKIE_FILE
dependencies: [bitcoind, fulcrum (optional)]
interfaces:
  ui: { type: ui, port: 8080 }
actions:
  - set-password
  - enable-address-lookup
  - disable-address-lookup
  - enable-public-access
  - disable-public-access
tasks:
  - { action: set-password, severity: critical }
  - { action: enable-address-lookup, severity: optional }
health_checks:
  - bitcoin-ui
  - bitcoin
```
