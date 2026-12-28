# AGENTS.md

This is a StartOS service-package repository — it builds a `.s9pk` for StartOS.

Develop it inside a StartOS packaging workspace created by `start-cli s9pk init-workspace`,
which provides the packaging guide and agent context one level up. If you're reading this in a
bare clone with no workspace, the full guide is at <https://docs.start9.com/packaging>.

- **The application is not here.** A change to the dashboard, the scene or the server goes to `Start9Labs/bitcoin-observatory`, and reaches this package as an image bump.
- **The application never names StartOS.** Text that tells the user what to do in StartOS reaches it through `OBS_PASSWORD_HELP` and `OBS_ADDRESS_LOOKUP_HELP` in `startos/main.ts`. Both name an action, so renaming one means changing its sentence in every locale.
