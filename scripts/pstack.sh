#!/bin/sh
# Keep the complete reference outside the app and agent auto-discovery paths.
set -eu
revision=0a7e681e52d45436846fd182ca728e7d5b5f7435
work=$(mktemp -d "${TMPDIR:-/tmp}/horner-pstack.XXXXXXXX")
git init -q "$work"
git -C "$work" fetch -q --depth=1 https://github.com/cursor/plugins.git "$revision"
git -C "$work" checkout -q "$revision" -- pstack
printf '%s\n' "$work/pstack"
