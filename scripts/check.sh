#!/usr/bin/env bash
# The one check: every test that matters for what changed since main. GitHub and the push guard run exactly this.
#   bash scripts/check.sh        what changed (commit first)
#   bash scripts/check.sh all    everything
# The tests imitate every outside service, so they need no network and no keys.
set -euo pipefail
cd "$(dirname "$0")/.."
# Lint the workflows and shell scripts where the tools are installed.
if command -v actionlint >/dev/null; then actionlint; fi
if command -v shellcheck >/dev/null; then shellcheck scripts/*.sh .githooks/pre-push; fi

all=${1:-}
# A change to how things are checked checks everything.
paths=(.github/workflows/check.yml scripts/check.sh package.json package-lock.json)
files=$(git diff --name-only origin/main...HEAD)
touched() { [[ $all == all ]] || grep -qE "^($1)" <<<"$files"; }
for p in "${paths[@]}"; do if grep -qxF "$p" <<<"$files"; then all=all; fi; done

# Install again only when the lockfile has changed since the last time.
install() { [[ node_modules/.package-lock.json -nt package-lock.json ]] || npm ci; }
# An installed Chrome will do. Cloud workspaces have one, and often can't download another.
browser() {
  install
  if [[ -z "${CI:-}" ]] && command -v google-chrome >/dev/null; then export BROWSER_CHANNEL=chrome; else node scripts/get-browser.mjs chromium; fi
}

echo "== documents"
node --test tests/docs.test.mjs
if touched 'cli/|tests/test_cli\.py'; then echo "== command line"; python3 tests/test_cli.py; fi
if touched 'engine/'; then echo "== engine"; cargo test --manifest-path engine/Cargo.toml; fi
if touched 'site/|engine/|scripts/|tests/(app|fixtures)'; then echo "== website"; browser; node --test tests/app.test.mjs; fi
if touched 'mcp/|site/js/|site/engine\.wasm'; then echo "== server for AI assistants"; (cd mcp && install && npm test); fi
if touched 'reddit-app/|site/'; then echo "== Reddit app"; browser; (cd reddit-app && install && npm test); fi
