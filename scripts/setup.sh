# Shared by ios-xcode.sh, iphone.sh and mac.sh, which source it. Works with macOS's bash 3.2.
stop() { printf '\n✗ %s\n' "$1" >&2; exit 1; }

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

# An optional setting, from the environment or .env. Read as text, never run as a script.
setting() {
  local value="${!1:-}"
  [ -n "$value" ] || [ ! -f "$root/.env" ] ||
    value=$(sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" "$root/.env" | tail -1 | tr -d "\"'[:space:]")
  printf %s "$value"
}

# Remembers the server that the iPhone app uses, in .env. "mac" goes back to the Mac's own.
save_server() {
  local value="${1%/}" rest
  [ "$value" != mac ] || value=
  [[ -z "$value" || "$value" =~ ^https://[0-9A-Za-z.-]+(:[0-9]+)?$ ]] ||
    stop "Sunucu adresi https://ornek.com biçiminde olmalı."
  rest=$(grep -v '^[[:space:]]*VM_SERVER_URL[[:space:]]*=' "$root/.env" 2>/dev/null || true)
  printf '%s\n' ${rest:+"$rest"} "VM_SERVER_URL=$value" >"$root/.env"
}

# Installs what is missing with Homebrew: find_tools node pod
find_tools() {
  local tool b
  if ! command -v brew >/dev/null; then
    for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do
      if [ -x "$b" ]; then eval "$("$b" shellenv)"; break; fi
    done
  fi
  for tool in "$@"; do
    case "$tool" in
      node)
        node_ready && continue
        command -v brew >/dev/null || stop "Node 22 veya üstü gerekli. Önce https://brew.sh adresindeki komutla Homebrew'u kur, sonra bu betiği yeniden çalıştır."
        echo "Node kuruluyor (bir kerelik)"
        brew list node@24 >/dev/null 2>&1 || brew install node@24
        PATH="$(brew --prefix node@24)/bin:$PATH"
        export PATH
        node_ready || stop "Node kurulamadı. Şunu çalıştır: brew install node@24"
        ;;
      pod)
        command -v pod >/dev/null && continue
        command -v brew >/dev/null || stop "CocoaPods gerekli. Önce https://brew.sh adresindeki komutla Homebrew'u kur, sonra bu betiği yeniden çalıştır."
        echo "CocoaPods kuruluyor (bir kerelik)"
        brew install cocoapods
        ;;
    esac
  done
}
node_ready() {
  command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]
}

find_xcode() {
  xcodebuild -version >/dev/null 2>&1 && xcrun --sdk iphoneos --show-sdk-path >/dev/null 2>&1 ||
    stop "Xcode'un iPhone bileşenleri hazır değil. Şunu çalıştır, sonra yeniden dene:
  sudo xcode-select -s /Applications/Xcode.app/Contents/Developer && sudo xcodebuild -runFirstLaunch
Yine olmazsa Xcode > Settings > Components bölümünden iOS'u indir."
}

# The teams of the accounts in Xcode, as "ABCDE12345 paid" or "ABCDE12345 free".
xcode_teams() {
  local key
  for key in IDEProvisioningTeamByIdentifier IDEProvisioningTeams; do
    defaults export com.apple.dt.Xcode - 2>/dev/null |
      plutil -extract "$key" json -o - - 2>/dev/null |
      node -e '
        let teams = [];
        try { teams = Object.values(JSON.parse(require("fs").readFileSync(0, "utf8"))).flat(); } catch {}
        for (const t of teams)
          if (/^[A-Z0-9]{10}$/.test(t?.teamID))
            console.log(t.teamID, Number(t.isFreeProvisioningTeam) ? "free" : "paid");' || true
  done | sort -u
}

# The teams of the signing certificates on this Mac. The team ID is the certificate's OU.
certificate_teams() {
  { security find-certificate -a -c "Apple Development" -p 2>/dev/null || true; } |
    awk '/BEGIN CERT/{c=""} {c=c $0 "\n"} /END CERT/{printf "%s", c | "openssl x509 -noout -subject"; close("openssl x509 -noout -subject")}' 2>/dev/null |
    sed -n 's/.*OU *= *\([A-Z0-9]\{10\}\).*/\1/p' | sort -u
}

# Sets team, team_kind (paid, free or unknown), team_found (1: not chosen by the user) and
# team_next (another one to try when the kind is unknown).
find_team() {
  local known certificates line id paid="" unknown="" free=""
  team=$(setting VM_APPLE_TEAM_ID) team_kind=unknown team_found= team_next=
  known=$(xcode_teams)
  if [ -n "$team" ]; then
    [[ "$team" =~ ^[A-Z0-9]{10}$ ]] || stop "VM_APPLE_TEAM_ID 10 harf ve rakamdan oluşmalı."
    case "$known" in
      *"$team paid"*) team_kind=paid ;;
      *"$team free"*) team_kind=free ;;
    esac
    return
  fi
  team_found=1
  certificates=$(certificate_teams)
  # A paid team that already has a certificate here comes first.
  for id in $certificates; do
    case "$known" in
      *"$id paid"*) paid="$paid $id" ;;
      *"$id free"*) ;;
      *) unknown="$unknown $id" ;;
    esac
  done
  while read -r id line; do
    case "$line" in
      paid) paid="$paid $id" ;;
      free) free="$free $id" ;;
    esac
  done <<<"$known"
  if [ -n "$paid" ]; then team_kind=paid; set -- $paid
  elif [ -n "$unknown" ]; then set -- $unknown
  elif [ -n "$free" ]; then team_kind=free; set -- $free
  else set --
  fi
  team=${1:-} team_next=
  [ "$team_kind" != unknown ] || team_next=${2:-}
}

# Waits for an iPhone on the cable. Sets phone (its UDID) and phone_name.
find_phone() {
  local list state told="" try
  list=$(mktemp)
  for try in $(seq 60); do
    : >"$list"
    xcrun devicectl list devices --json-output "$list" >/dev/null 2>&1 || true
    state=$(node -e '
      let all = [];
      try { all = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).result.devices; } catch {}
      const phones = all.filter((d) => d.hardwareProperties?.deviceType === "iPhone" &&
        d.hardwareProperties.reality !== "simulated" && d.connectionProperties?.tunnelState !== "unavailable");
      const wired = (d) => d.connectionProperties.transportType === "wired";
      const d = phones.sort((a, b) => wired(b) - wired(a))[0];
      if (!d) console.log("none");
      else if (d.connectionProperties.pairingState !== "paired") console.log("untrusted");
      else if (d.deviceProperties?.developerModeStatus === "disabled") console.log("developer");
      else console.log("ready", d.hardwareProperties.udid, d.deviceProperties?.name ?? "iPhone");
    ' "$list")
    case "$state" in
      ready*)
        rm -f "$list"
        read -r _ phone phone_name <<<"$state"
        return
        ;;
    esac
    if [ "$state" != "$told" ]; then
      told=$state
      case "$state" in
        none) echo "Bekleniyor: iPhone'u kabloyla bağla ve kilidini aç." ;;
        untrusted) echo "Bekleniyor: telefonda Bu Bilgisayara Güven'e dokun." ;;
        developer) echo "Bekleniyor: telefonda Ayarlar > Gizlilik ve Güvenlik > Geliştirici Modu'nu aç. Telefon yeniden başlar." ;;
      esac
    fi
    sleep 5
  done
  rm -f "$list"
  stop "iPhone hazır olmadı. Kabloyu ve telefondaki izinleri kontrol edip betiği yeniden çalıştır."
}

# Uses the iPhone simulator that is already open, or opens the newest one. Sets sim and sim_name.
find_simulator() {
  local found
  found=$(xcrun simctl list devices available -j | node -e '
    const { devices } = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const version = (runtime) => (runtime.match(/iOS-(\d+)-(\d+)/) ?? [0, 0, 0]).slice(1).map(Number);
    const all = Object.entries(devices)
      .filter(([runtime]) => /iOS-/.test(runtime))
      .sort(([a], [b]) => version(b)[0] - version(a)[0] || version(b)[1] - version(a)[1])
      .flatMap(([, list]) => list.filter((d) => d.name.startsWith("iPhone")));
    const d = all.find((d) => d.state === "Booted") ?? all[0];
    if (d) console.log(d.udid, d.name);') || true
  [ -n "$found" ] || stop "iPhone simülatörü yok. Xcode > Settings > Components bölümünden iOS'u indir, sonra betiği yeniden çalıştır."
  read -r sim sim_name <<<"$found"
  # Booted before the window opens, because the Simulator app would boot it at the same time.
  xcrun simctl boot "$sim" 2>/dev/null || true
  xcrun simctl bootstatus "$sim" >/dev/null || stop "Simülatör açılmadı: $sim_name. Simulator uygulamasını kapatıp betiği yeniden çalıştır."
  open -a Simulator --args -CurrentDeviceUDID "$sim"
}
