ARCHES := x86 arm

include node_modules/@start9labs/start-sdk/s9pk.mk

# `s9pk list-ingredients` names the Dockerfile but not what it copies.
$(BASE_NAME).s9pk $(BASE_NAME)_x86_64.s9pk $(BASE_NAME)_aarch64.s9pk: $(shell find app/scene app/server app/web \( -name node_modules -o -name target -o -name dist -o -name .angular \) -prune -o -type f -print)
