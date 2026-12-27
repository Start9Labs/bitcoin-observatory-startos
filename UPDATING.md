# Updating the upstream version

There is no separate upstream. Bitcoin Observatory's source is `app/` in this repository, and its version is the part before the colon in `version`, in `startos/versions/current.ts`. The build also pins two base images in the root `Dockerfile`.

## Determining the upstream version

### The application

The released version is the newest `v*` tag of this repository. A change under `app/` since that tag is a new version:

```sh
git log --oneline "$(git describe --tags --abbrev=0)"..HEAD -- app
```

### Base images

`node` builds the web app and `rust` builds the server; neither is in the finished image. Take the newest Node release line with long-term support, and the newest stable Rust, both on Debian slim:

- Node: <https://hub.docker.com/_/node/tags?name=trixie-slim>
- Rust: <https://hub.docker.com/_/rust/tags?name=slim-trixie>

## Applying the bump

### The application

Set `version` in `startos/versions/current.ts` to `<version>:0`. Merging to `master` tags and releases it.

### Base images

Each `FROM` pins a tag and its digest, and the two change together. Read the digest of a tag with:

```sh
docker buildx imagetools inspect docker.io/library/node:<tag>
```
