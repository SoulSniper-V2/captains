#!/usr/bin/env bash
# A cloud machine for captains, on Instabox (https://instabox.sh).
#   cloud.sh check                     is Instabox signed in, and what may this account make
#   cloud.sh new <name> [cpus] [GB]    make a machine that runs T3 Code (default 2 CPUs, 4 GB)
#   cloud.sh pair <name>               a new pairing link for one, when the old one was used or expired
#   cloud.sh update <name>             bring its T3 Code to the version of this machine
# Anything after "--" goes to instabox create, like: cloud.sh new cloud 2 4 -- --delete-after 24h
# The pairing link goes to a file for the sidebar, not to the output.
set -euo pipefail

t3_port=3774
port=3775
machines="$HOME/.t3-captains/machines"
repo="https://github.com/SoulSniper-V2/captains"

die() { printf '%s\n' "$*" >&2; exit 1; }
box() { if command -v instabox >/dev/null; then instabox "$@"; else npx --yes instabox@latest "$@"; fi; }
# Prints one field of the JSON on stdin, or nothing.
field() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s)[process.argv[1]]??"")}catch{}})' "$1"
}
# What a machine costs in a month without a break.
monthly() { node -p "Math.round(($1 * 0.004 + $2 * 0.00225) * 730)"; }

valid_name() {
  [[ "${1:-}" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || die "Give it a short name of small letters, digits and dashes, like: cloud"
}

signed_in() {
  box whoami >/dev/null 2>&1 || die "Not signed in to Instabox. Run: instabox login (or npx instabox@latest login).
It prints a page and a code. Give both to the user and wait until it finishes."
}

# The version of T3 Code on this machine, so that both speak the same language.
t3_version() {
  local state="${T3CODE_HOME:-$HOME/.t3}/userdata/server-runtime.json" version="${T3_VERSION:-}"
  if [ -z "$version" ] && [ -f "$state" ]; then version="$(field serverVersion <"$state")"; fi
  [ -n "$version" ] || version="$(t3 --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+[^ ]*' || true)"
  echo "${version:-latest}"
}

check() {
  signed_in
  local me; me="$(box whoami --json)"
  echo "Signed in to Instabox."
  if [ "$(field alwaysOnAllowed <<<"$me")" = false ]; then
    echo "This plan pauses machines when they are idle, so one can't stand in for another machine. Always on needs a paid plan."
  fi
  node -e '
    for (const { vcpus, memMiB } of JSON.parse(process.argv[1]).allowedSpecs ?? [])
      console.log(`${vcpus} CPUs, ${memMiB / 1024} GB`)' "$me" |
    while read -r cpus _ gb _; do echo "$cpus CPUs, $gb GB: about \$$(monthly "$cpus" "$gb") a month if it never sleeps"; done
  echo "These are estimates. The plan's own fee and prices: https://instabox.sh/docs"
}

# Runs on the new machine. Its T3 Code is older than most apps, so this gets the same version. It
# also puts a small door in front: Instabox's proxy moves the public address from Host to
# X-Forwarded-Host, and T3 Code only lets a device in when Host is the address that device used.
setup_script() {
  cat <<SETUP
#!/bin/bash
set -euo pipefail
npm install -g --prefix "\$HOME/.local" "t3@$1" >/tmp/t3-install.log 2>&1 || { tail -5 /tmp/t3-install.log; exit 1; }
mkdir -p "\$HOME/.local/share/captains"
cat >"\$HOME/.local/share/captains/door.mjs" <<'DOOR'
import http from "node:http";
import net from "node:net";
const to = { host: "127.0.0.1", port: $t3_port };
const address = (headers) => headers["x-forwarded-host"] ?? headers.host ?? "";
http
  .createServer((request, response) => {
    const headers = { ...request.headers, host: address(request.headers) };
    const onward = http.request({ ...to, method: request.method, path: request.url, headers }, (answer) => {
      response.writeHead(answer.statusCode, answer.rawHeaders);
      answer.pipe(response);
    });
    onward.on("error", () => (response.headersSent ? response.destroy() : response.writeHead(502).end()));
    response.on("close", () => onward.destroy());
    request.pipe(onward);
  })
  .on("upgrade", (request, socket, head) => {
    const onward = net.connect(to, () => {
      const lines = [request.method + " " + request.url + " HTTP/1.1", "host: " + address(request.headers)];
      for (let at = 0; at < request.rawHeaders.length; at += 2)
        if (request.rawHeaders[at].toLowerCase() !== "host")
          lines.push(request.rawHeaders[at] + ": " + request.rawHeaders[at + 1]);
      onward.write(lines.join("\r\n") + "\r\n\r\n");
      onward.write(head);
      socket.pipe(onward).pipe(socket);
    });
    const stop = () => (socket.destroy(), onward.destroy());
    for (const end of [socket, onward]) end.on("error", stop).on("close", stop);
  })
  .listen($port, "0.0.0.0");
DOOR
sudo mkdir -p /etc/systemd/system/t3-instabox.service.d
printf '[Service]\nEnvironment="T3CODE_ENVIRONMENT_LABEL=$2"\n' |
  sudo tee /etc/systemd/system/t3-instabox.service.d/20-captains.conf >/dev/null
sudo tee /etc/systemd/system/captains-door.service >/dev/null <<UNIT
[Unit]
Description=Lets devices reach T3 Code through the public address
After=network-online.target
[Service]
User=\$(id -un)
ExecStart=\$(command -v node) \$HOME/.local/share/captains/door.mjs
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --quiet captains-door
sudo systemctl restart t3-instabox captains-door
for _ in \$(seq 60); do
  if curl -fsS http://127.0.0.1:$port/.well-known/t3/environment 2>/dev/null | grep -q '"label":"$2"'; then
    echo "\$("\$HOME/.local/bin/t3" --version) runs."
    exit 0
  fi
  sleep 0.5
done
echo "T3 Code did not start:"
sudo journalctl -u t3-instabox -u captains-door -n 15 --no-pager
exit 1
SETUP
}

saved() { if [ -f "$machines/$1.json" ]; then field "$2" <"$machines/$1.json"; fi; }

write_pairing() {
  local name="$1" about="$2" price="$3" url token
  url="$(box port publish "$name" "$port" --name "T3 Code" --json | field url)"
  # shellcheck disable=SC2016
  token="$(box exec "$name" -- '~/.local/bin/t3 pair --base-dir "$HOME/.t3-instabox/$(cat /etc/machine-id)" --ttl 1h | sed -n "s/^Token: *//p"' | tr -d '\r\n ')"
  { [ -n "$url" ] && [ -n "$token" ]; } || die "$name runs, but gave no pairing link. Try: cloud.sh pair $name"
  mkdir -p "$machines"
  chmod 700 "$machines"
  (
    umask 077
    LABEL="$name" ABOUT="$about" PRICE="$price" LINK="$url/pair#token=$token" node -e '
      const { LABEL: label, ABOUT: about, PRICE: price, LINK: pairingUrl } = process.env;
      console.log(JSON.stringify({ label, about, price, pairingUrl }, null, 2));' >"$machines/$name.json"
  )
  printf 'End your reply with this line, on its own. The user sees a button. It works once, within the hour.\n\n[Add %s](%s#machine=%s)\n' "$name" "$repo" "$name"
}

new() {
  local name="${1:-}" cpus=2 gb=4
  valid_name "$name"
  shift
  if [ $# -gt 0 ] && [ "$1" != -- ]; then cpus="$1"; shift; fi
  if [ $# -gt 0 ] && [ "$1" != -- ]; then gb="$1"; shift; fi
  if [ "${1:-}" = -- ]; then shift; fi
  [[ "$cpus" =~ ^[0-9]+$ && "$gb" =~ ^[0-9]+$ ]] || die "CPUs and GB are whole numbers, like: cloud.sh new $name 2 4"
  signed_in
  if box get "$name" >/dev/null 2>&1; then
    die "There is a machine called $name already. For a new link to it: cloud.sh pair $name"
  fi
  setup_script "$(t3_version)" "$name" |
    box create --name "$name" --template t3 --vcpus "$cpus" --mem-mib "$((gb * 1024))" --auto-suspend 0 \
      --meta made-by=captains "$@" --setup-file - >&2 ||
    die "Instabox could not finish it. The reason is above. See if it exists: instabox get $name"
  write_pairing "$name" "$cpus CPUs, $gb GB, always on" "about \$$(monthly "$cpus" "$gb") a month"
}

pair() {
  valid_name "${1:-}"
  signed_in
  write_pairing "$1" "$(saved "$1" about)" "$(saved "$1" price)"
}

update() {
  valid_name "${1:-}"
  signed_in
  setup_script "$(t3_version)" "$1" | box exec --timeout 300 --stdin "$1" -- bash
}

case "${1:-}" in
  check | new | pair | update)
    command="$1"
    shift
    "$command" "$@"
    ;;
  *)
    sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
