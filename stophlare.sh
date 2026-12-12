#!/usr/bin/env bash
# stophlare's commands for its Owner: deploy, CLIProxyAPI's logins, and pairing.
# $STOPHLARE_CONFIG (default ~/.config/stophlare-new, 0700) holds the Deployment, outside the source:
#   deploy.env       CLOUDFLARE_ACCOUNT_ID, T3FLARE_WORKERS_DEV_SUBDOMAIN, T3FLARE_T3_TRACK, T3FLARE_OWNER_EMAIL
#   secrets.env      STOPHLARE_TOKEN (the admin and /_stophlare/ bearer), T3_BOOTSTRAP_TOKEN and CLIPROXY_KEY (the
#                    Model endpoints' key at CLIProxyAPI), made by the first deploy
#   github-app.json  the GitHub App agents use: { id, pem }
#   url              the Environment's URL, written by deploy
set -Eeuo pipefail
trap 'echo "stophlare.sh: line $LINENO failed: $BASH_COMMAND" >&2' ERR

dir=${STOPHLARE_CONFIG:-$HOME/.config/stophlare-new}
secrets=$dir/secrets.env
url_file=$dir/url
stage=stophlare
repo=$(cd "$(dirname "$0")" && pwd)

usage() {
  cat <<EOF
usage: ./stophlare.sh <command>

  deploy          deploy stage $stage with the wrangler login (images build only when they changed)
  login claude    sign the cloud CLIProxyAPI in to a Claude subscription
  login codex     sign the cloud CLIProxyAPI in to a ChatGPT (Codex) subscription
  import [dir]    copy logins from a local CLIProxyAPI (default ~/.cli-proxy-api)
  status          whether CLIProxyAPI runs, and the logins it holds
  pair            open pairing for 15 minutes and print the first client's link
  laptop-key      the key a laptop CLI uses at <url>/_stophlare/cli
EOF
  exit 1
}

token() { grep '^STOPHLARE_TOKEN=' "$secrets" | cut -d= -f2-; }
base() { cat "$url_file"; }
api() { curl -sS --fail-with-body -H "authorization: Bearer $(token)" "$@"; }
in_proxy() { api -X POST --data "$1" "$(base)/_stophlare/cliproxy/run"; }
field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s)[process.argv[1]];process.stdout.write(typeof v==="string"?v:JSON.stringify(v))})' "$1"; }

deploy() {
  [ -f "$secrets" ] || (umask 077 && printf 'STOPHLARE_TOKEN=%s\nT3_BOOTSTRAP_TOKEN=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > "$secrets")
  grep -q '^CLIPROXY_KEY=' "$secrets" || echo "CLIPROXY_KEY=$(openssl rand -hex 32)" >> "$secrets"
  set -a
  . "$dir/deploy.env"
  . "$secrets"
  set +a
  # No Access on this stage: the admin routes and the Settings API take STOPHLARE_TOKEN alone (src/worker.ts).
  export T3FLARE_ACCESS=bearer T3FLARE_ACCESS_TEAM_DOMAIN=unused.cloudflareaccess.com T3FLARE_ADMIN_TOKEN=$STOPHLARE_TOKEN
  T3FLARE_GITHUB_APP_ID=$(node -p 'require(process.argv[1]).id' "$dir/github-app.json")
  T3FLARE_GITHUB_APP_PRIVATE_KEY=$(node -p 'require(process.argv[1]).pem' "$dir/github-app.json")
  CLOUDFLARE_API_TOKEN=$(bunx wrangler auth token --json | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).token')
  export T3FLARE_GITHUB_APP_ID T3FLARE_GITHUB_APP_PRIVATE_KEY CLOUDFLARE_API_TOKEN
  (cd "$repo/apps/environment" && node scripts/stage.ts deploy "$stage" "$@")
  echo "https://t3flare-environment-$stage.$T3FLARE_WORKERS_DEV_SUBDOMAIN.workers.dev" > "$url_file"
}

login() {
  case ${1:-} in
    claude) flag=-claude-login ;;
    codex) flag=-codex-device-login ;;
    *) usage ;;
  esac
  in_proxy "[\"sh\",\"-c\",\"cd /CLIProxyAPI && setsid ./CLIProxyAPI $flag -no-browser > /tmp/login.log 2>&1 < /dev/null & echo \$! > /tmp/login.pid\"]" > /dev/null
  sleep 3
  log=$(in_proxy '["cat","/tmp/login.log"]' | field stdout)
  echo "$log" | grep -E '^https://|device URL|device code' || { echo "$log" >&2; exit 1; }
  if [ "$1" = claude ]; then
    echo
    echo "Open the URL above and approve. Your browser then fails to load a localhost page."
    read -rp "Paste that page's full address here: " callback
    case $callback in http://localhost:*/callback\?*) ;; *) echo "that is not the localhost callback address" >&2; exit 1 ;; esac
    in_proxy "[\"curl\",\"-s\",\"${callback/localhost/127.0.0.1}\"]" > /dev/null
  else
    echo
    echo "Open the URL above, enter the code, and approve. Waiting..."
  fi
  until in_proxy '["sh","-c","! test -d /proc/$(cat /tmp/login.pid)"]' | grep -q '"exitCode":0'; do sleep 3; done
  in_proxy '["sh","-c","tail -2 /tmp/login.log"]' | field stdout
  status
}

import_logins() {
  from=${1:-$HOME/.cli-proxy-api}
  (cd "$from" && find . -maxdepth 1 -type f -name '*.json' -size +0 -print0 | tar --null -T - -cf -) |
    api -H 'content-type: application/x-tar' --data-binary @- "$(base)/_stophlare/cliproxy/import"
  echo
}

status() { api "$(base)/_stophlare/cliproxy/status"; echo; }
pair() { api -X POST "$(base)/_stophlare/pair" | field pairUrl; echo; }
laptop_key() { api "$(base)/_stophlare/laptop-key" | field key; echo; }

case ${1:-} in
  deploy) shift; deploy "$@" ;;
  login) login "${2:-}" ;;
  import) import_logins "${2:-}" ;;
  status) status ;;
  pair) pair ;;
  laptop-key) laptop_key ;;
  *) usage ;;
esac
