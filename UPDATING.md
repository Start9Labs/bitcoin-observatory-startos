# Updating the upstream version

Bitcoin Observatory is the published image `ghcr.io/start9labs/bitcoin-observatory`, built by the upstream repo's CI. Pushing a `v<version>` tag there publishes `:<version>`; `:latest` follows upstream `master` and is never pinned.

## Determining the upstream version

The pin is `images.observatory.source.dockerTag` in `startos/manifest/index.ts`. The latest release is the newest `v*` tag on the upstream repo:

```sh
gh api repos/Start9Labs/bitcoin-observatory/tags --jq '.[].name' | grep '^v' | sort -V | tail -1
```

Confirm the image exists before bumping: `docker manifest inspect ghcr.io/start9labs/bitcoin-observatory:<version>`.

## Applying the bump

Set `dockerTag` to `ghcr.io/start9labs/bitcoin-observatory:<version>`, without the tag's `v`, and set `version` in `startos/versions/current.ts` to `<version>:0`.

The package relies on three things upstream can change: the `OBS_*` variables set in `startos/main.ts`, the `status` and `statusMessage` fields of `GET /api/health`, and `/observatory hash-password` reading the password from standard input. Check the upstream diff for each.
