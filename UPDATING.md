# Updating the upstream version

Start9 Bitcoin UI is the published image `ghcr.io/start9labs/start9-bitcoin-ui`, built by the upstream repo's CI. Pushing a `v<version>` tag there publishes `:<version>`; `:latest` follows upstream `master` and is never pinned.

## Determining the upstream version

Find the newest stable tag on the upstream repo:

```sh
gh api --paginate repos/Start9Labs/start9-bitcoin-ui/tags --jq '.[].name' \
  | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1
```

Inspect `ghcr.io/start9labs/start9-bitcoin-ui:<version>` (without the `v`) with `docker buildx imagetools inspect`. Confirm both `linux/amd64` and `linux/arm64` and record the top-level index digest, not a platform digest.

## Applying the bump

Update the tag and digest in `images['bitcoin-ui'].source.dockerTag` in `startos/manifest/index.ts` together, as `ghcr.io/start9labs/start9-bitcoin-ui:<version>@sha256:<digest>`. Set `version` in `startos/versions/current.ts` to `<version>:0`.

Check the upstream diff for changes to the image entrypoint, the default web root (`/web`) and data directory (`/data`), the `BITCOIN_UI_*` variables set in `startos/main.ts`, the `status` and `statusMessage` fields of `GET /api/health`, and the `/bitcoin-ui hash-password` command that reads from standard input.
