#!/bin/bash
# Starts the bundled trial server and runs the contract check and the iPhone screens on it.
# Needs apps/macos/server (node server.mjs) and npm ci in apps/mobile. Not as root.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD/apps/macos/server/$(node -p 'process.platform+"-"+process.arch')"
work=$(mktemp -d)
mkfifo "$work/in"
PYTHONPATH="$root/packages" PYTHONDONTWRITEBYTECODE=1 "$root/python/bin/python3.13" -m vm.local \
  --data "$work/data" --postgres "$root/postgres/native" --lan --offline <"$work/in" >"$work/out" &
server=$!
exec 3>"$work/in" # the server stops when this closes
trap 'exec 3>&-; wait $server || true; rm -rf "$work"' EXIT
for _ in $(seq 120); do [ -s "$work/out" ] && break; kill -0 $server; sleep 0.5; done
field() { node -p 'JSON.parse(fs.readFileSync(process.argv[1]))[process.argv[2]]' "$work/out" "$1"; }
VM_TRIAL_ORIGIN=$(field origin) VM_TRIAL_CODE=$(field code)
export VM_TRIAL_ORIGIN VM_TRIAL_CODE EXPO_PUBLIC_TRIAL=1 EXPO_PUBLIC_MODE=api
VM_TEST_ORIGIN=$VM_TRIAL_ORIGIN VM_TEST_BEARER=$(node -e '
const [origin, code] = [process.env.VM_TRIAL_ORIGIN, process.env.VM_TRIAL_CODE];
const post = async (path, body) => (await fetch(origin + path, { method: "POST",
  headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
(async () => {
  const { nonce } = await post("/v1/auth/challenge");
  const { idToken } = await post("/trial/identity", { account: "a", code, nonce });
  console.log((await post("/v1/auth/apple", { idToken, nonce })).accessToken);
})();') node scripts/check-backend.cjs
npm --prefix apps/mobile run test:trial
