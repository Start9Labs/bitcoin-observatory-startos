<p align="center">
  <img src="icon.svg" alt="Bitcoin Observatory Logo" width="21%">
</p>

# Bitcoin Observatory on StartOS

> Everything not listed in this document should behave the same as upstream
> Bitcoin Observatory. If a feature, setting, or behavior is not mentioned here,
> the upstream documentation is accurate and fully applicable — see the
> Documentation section of `instructions.md` for links.

[Bitcoin Observatory](https://github.com/Start9Labs/bitcoin-observatory) shows a Bitcoin node as a live dashboard and a 3D scene. It only reads the node. This package runs the upstream image unmodified and adds what the image cannot do for itself: an action that generates the password and keeps only its hash, the connection to the Bitcoin node on the same server and its RPC cookie, an optional dependency on an indexer for looking up addresses, and health checks.

- **Upstream repo:** <https://github.com/Start9Labs/bitcoin-observatory>
- **Wrapper repo:** <https://github.com/Start9Labs/bitcoin-observatory-startos>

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
| Image         | `ghcr.io/start9labs/bitcoin-observatory`               |
| Architectures | x86_64, aarch64                                        |
| Entrypoint    | Upstream's, via `sdk.useEntrypoint()`; nothing changed |

| Subcontainer    | Purpose                                                             |
| --------------- | ------------------------------------------------------------------- |
| `observatory`   | The server                                                          |
| `hash-password` | Temporary: **Set Password** runs `/observatory hash-password` in it |

The image holds no shell, so `start-cli package attach` has none to open.

## Volume and Data Layout

The package has two volumes, and reads one that belongs to Bitcoin.

| Volume             | Mounted at     | Holds                                                                                                                                                                                                  |
| ------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `main`             | `/data`        | The application's data, in `observatory/`: `history.json`, the last day of charted samples, and `chain/`, a cache of block times and transaction counts. The key that signs login sessions is here too |
| `startos`          | not mounted    | `store.json`, the hash of the web interface password and the Address Lookup choice                                                                                                                     |
| Bitcoin's `public` | `/mnt/bitcoin` | Read-only: the RPC cookie Bitcoin publishes for the services that depend on it. Bitcoin's own data stays out                                                                                           |

## File Models

The package keeps one file of its own.

- **`store.json`** (JSON, `startos` volume) holds two values. A hand edit to either survives, and the service restarts to follow it.
  - `addressIndexer` is `off`, `electrs` or `fulcrum`: the choice made in **Address Lookup**, and `off` until one is made.
  - `passwordHash` is the Argon2id hash of the web interface password. The password itself is stored nowhere. Only **Set Password** writes it. Removing the value brings back the **Set Password** task, which stops the service until it is done.

The server itself reads no configuration file. The package sets these environment variables on every start; what each one means is in the Configuration section of the upstream README.

| Variable                  | Value                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `OBS_LISTEN`              | Port 8080 on every address, IPv4 and IPv6                                                                        |
| `OBS_DATA_DIR`            | `/data/observatory`                                                                                              |
| `OBS_PASSWORD_HASH`       | `passwordHash` from `store.json`. Not set while there is none                                                    |
| `OBS_PASSWORD_HELP`       | A sentence pointing at **Set Password**, in the server's language                                                |
| `OBS_ELECTRUM_ADDR`       | The chosen indexer's address on this server. Not set while Address Lookup is off or the indexer is not installed |
| `OBS_ADDRESS_LOOKUP_HELP` | A sentence pointing at **Address Lookup**, in the server's language                                              |
| `OBS_RPC_URL`             | Bitcoin's RPC address on this server. Not set while Bitcoin has no address to give                               |
| `OBS_RPC_COOKIE_FILE`     | The RPC cookie in `/mnt/bitcoin`                                                                                 |

The service restarts by itself when either value in `store.json` changes, and when the address of Bitcoin or of the chosen indexer does, as when one is installed or removed.

## Dependencies

Bitcoin is always required. One indexer is too while Address Lookup names it, and neither is otherwise.

- **Bitcoin** (`bitcoind`), any flavor that publishes its RPC cookie on a `public` volume. It must be running and pass its `bitcoind` health check; it does not have to be synced. The package uses it for everything it shows, and mounts its `public` volume read-only.
- **Electrs** (`electrs`) or **Fulcrum** (`fulcrum`), whichever is chosen in **Address Lookup**. It must be running and pass its own sync check (`sync` for Electrs, `sync-progress` for Fulcrum), because it cannot answer before its index is built. The package mounts nothing from it.

A missing, stopped or syncing indexer only stops address lookups, and the search box says why. Everything else on the page keeps working.

Lookups go from the application to the indexer over the server's internal network, and nowhere else.

Without Bitcoin installed, the web interface still runs and the **Bitcoin Connection** check says what is missing. With a Bitcoin too old to have the `public` volume, the web interface does not run at all, and **Bitcoin Connection** asks for Bitcoin to be updated; the service starts normally once it is.

## Network Access and Interfaces

One interface, serving the web app and its API on the same port.

| Interface     | Id   | Type | Port | Protocol | Purpose                                    |
| ------------- | ---- | ---- | ---- | -------- | ------------------------------------------ |
| Web Interface | `ui` | `ui` | 8080 | HTTP     | The dashboard, the 3D scene and `/api/...` |

Upstream's own login gates the page: a password, with no username. StartOS adds no login of its own in front of it, and other services on the server are asked for the password like anyone else. `/api/health`, which the **Bitcoin Connection** check reads, needs none.

## Installation and First-Run Flow

There is no setup wizard and no default password. A fresh install asks the user to run **Set Password**, and does not start until they have.

The first connection to Bitcoin fills the cache in `observatory/chain/` from Bitcoin, in the background.

## Actions

Two actions.

- **Set Password** (`set-password`): for a fresh install, and for a password that was lost or leaked. It generates a random password, stores its hash in `store.json` and returns the password, which cannot be shown again. It takes a few seconds and works whether the service is started or stopped; a running service restarts. Every run makes another new password and ends every session.
- **Address Lookup** (`address-lookup`): to turn on looking up Bitcoin addresses in the search box, to change indexer, or to turn it off. It stores the choice in `store.json`, which adds, swaps or removes the dependency on the indexer. It finishes at once and works whether the service is started or stopped; a running service restarts when the choice changes. Logins are kept. Making the same choice again changes nothing. It does not install the indexer: StartOS lists it as a missing dependency until the user does.

## Tasks

One task.

- **Set Password**, critical: raised whenever `store.json` holds no password hash, which is the case after a fresh install. The service cannot start until it is done. Running the action clears it, and it comes back only if the hash is removed. A restored service has its hash, so it is not asked.

## Health Checks

Two checks.

- **Web Interface** (`observatory`): the application is listening on its port. A failure that lasts beyond the first seconds means the process is not staying up; read the service logs.
- **Bitcoin Connection** (`bitcoin`): what the application reports about the node, from its own `/api/health`, once the web interface is up. The message is the application's, or Bitcoin's own startup text.
  - _Starting_: the node is absent, starting or warming up. It clears by itself when Bitcoin is ready.
  - _Failure_: the node is there but cannot be used, or the application is not answering. Check that Bitcoin is running and healthy, then restart this service. "Update Bitcoin so Bitcoin Observatory can connect to it" means the installed Bitcoin is too old.

A node that is still syncing is a success.

## Backups and Restore

Both volumes are copied, `startos` whole and `main` without `observatory/chain/`. That cache is left out because the application rebuilds it from Bitcoin.

A restored service keeps its password, its Address Lookup choice and its charted history. It needs Bitcoin installed, and the chosen indexer for address lookups, and refills the chain cache in the background.

## Limitations and Differences

1. The password is always a random one. Upstream accepts any password; here the user cannot choose it.
2. The node is the Bitcoin service on the same server, and the indexer is Electrs or Fulcrum on the same server. Neither can be pointed elsewhere, and upstream's RPC username and password settings are not available.

---

## Quick Reference for AI Consumers

```yaml
package_id: bitcoin-observatory
image: ghcr.io/start9labs/bitcoin-observatory
architectures: [x86_64, aarch64]
subcontainers: [observatory, hash-password]
volumes:
  main: /data
  startos: not mounted
file_models:
  - store.json
startos_managed_env_vars:
  - OBS_LISTEN
  - OBS_DATA_DIR
  - OBS_PASSWORD_HASH
  - OBS_PASSWORD_HELP
  - OBS_ELECTRUM_ADDR
  - OBS_ADDRESS_LOOKUP_HELP
  - OBS_RPC_URL
  - OBS_RPC_COOKIE_FILE
dependencies: [bitcoind, electrs (optional), fulcrum (optional)]
interfaces:
  ui: { type: ui, port: 8080 }
actions:
  - set-password
  - address-lookup
tasks:
  - { action: set-password, severity: critical }
health_checks:
  - observatory
  - bitcoin
```
