# AGENTS.md

This is a StartOS service-package repository — it builds a `.s9pk` for StartOS.

Develop it inside a StartOS packaging workspace created by `start-cli s9pk init-workspace`,
which provides the packaging guide and agent context one level up. If you're reading this in a
bare clone with no workspace, the full guide is at <https://docs.start9.com/packaging>.

- **The application lives here too, in `app/`.** Read `app/ARCHITECTURE.md` before changing it. The root holds only the packaging.
- **Develop the application without a node or a StartOS box:**
  - mock API: `node app/mock/server.mjs`
  - 3D scene alone: `npm run dev` in `app/scene`, against the mock
  - web app: `npm start` in `app/web`
  - server: `cargo test` and `cargo run` in `app/server`, configured by the `OBS_*` variables in `startos/main.ts`
- **Keep the server free of C dependencies and TLS.** The `Dockerfile` cross-compiles it with `rust-lld` and no C cross-toolchain, so a crate that builds C fails the aarch64 image.
- **A new directory the `Dockerfile` copies from also goes in the `Makefile`'s prerequisites**, or `make` keeps the old `.s9pk` after a change there.
