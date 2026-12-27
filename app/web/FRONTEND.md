# FRONTEND.md — Bitcoin Observatory

Facts the `start9-frontend` skill needs about the Observatory web app. The wire contract is in
[`../ARCHITECTURE.md`](../ARCHITECTURE.md).

## Workspace

- `npm ci` here and in `../scene`, then `npm run build` writes `dist/observatory/browser/`. The
  build compiles `../scene/src`, whose `three` resolves from `../scene/node_modules`.
- `npm start` serves `127.0.0.1:4201` and proxies `/api` to the mock,
  `node ../mock/server.mjs --port 8101`; add `--auth` for a login
  (password `observatory`).
- Icons are the asset copy.

## Change detection

Zoneless.

## Theme

Dark, `provideTaiga({ mode: 'dark' })`. Tokens, the `glass` appearance and the `g-*` utilities are
in `src/styles.scss`. The accent and the network colours come from
`@observatory/scene/contract`, never from the sheet. Fonts are bundled: the app makes no request
to another origin.

## i18n

None; strings are English literals.

## Backend

Same-origin `/api`, through the functions of `@observatory/scene/feed` alone.

- `AuthService` holds the `Session`. The `''` route matches the observatory when it is
  authenticated and the login page otherwise, so every login or logout re-runs the match.
- `FeedService` owns the one feed, exposes its state as signals and hands the feed itself to the
  scene. The observatory page provides it, so it opens after login and closes on logout.
- `SelectionService`, provided beside it, holds the open card and the ones it was reached through:
  `select` opens a card afresh, `follow` opens one from inside another, `back` returns. The `Scene`
  directive turns its `pick` into calls on the scene; nothing else calls `focus` or `home`.

## Shared libraries

`@observatory/scene` is the scene library and pulls in `three`, so only a dynamic import may name
it. Types, constants and the feed client come from `@observatory/scene/api`, `/contract` and
`/feed`.

## Verify

`npm run check`, `npm run format:check`, `npm run build`.

## Rules

- The app's `mobile` breakpoint is 960px, set by `TUI_MEDIA`: below it the two rails leave no room
  for the scene.
- Cinema mode lives in the URL (`?cinema=1`); which panels are open lives in
  `localStorage`.
- A page-wide key handler ignores a press for which `isTyping` is true.
- The page must work with no scene: `Scene.failed` switches it to a two-column dashboard.
