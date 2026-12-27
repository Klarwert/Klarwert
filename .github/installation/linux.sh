#!/bin/bash
# Installiert Thesarium unter Linux wie ein Mensch und prüft es: installieren, starten, noch einmal starten,
# alle Daten löschen, entfernen. Läuft als root in einem frischen System, die App selbst als normaler Benutzer.
#
#   linux.sh <neues Paket> [Paket von 0.1.2, von dem aus aktualisiert wird]
#
# Mit OHNE_SCHLUESSELBUND=ja wie auf einem schlanken Desktop, auf dem kein Schlüsselbund läuft.
set -euo pipefail

# Bis 0.2.4 hieß die App Klarwert. Beim ersten Start ziehen ihre Daten um.
neu=$(realpath "$1")
alt=${2:+$(realpath "$2")}
# Unter /tmp, weil der Testbenutzer den Projektordner nicht betreten darf.
bilder=/tmp/bilder
mkdir -p "$bilder" bilder && chmod 777 "$bilder"
trap 'cp -r "$bilder/." bilder/' EXIT

paket() { # installieren|entfernen <Datei oder Name>
  case "$1-$(command -v apt-get dnf zypper | head -1)" in
    installieren-*apt-get) apt-get install -y "$2" ;;
    entfernen-*apt-get) apt-get purge -y "$2" ;;
    installieren-*dnf) dnf install -y "$2" ;;
    entfernen-*dnf) dnf remove -y "$2" ;;
    installieren-*zypper) zypper --non-interactive install --allow-unsigned-rpm "$2" ;;
    entfernen-*zypper) zypper --non-interactive remove "$2" ;;
  esac
}

echo "::group::Vorbereiten"
if command -v apt-get >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
fi
id mensch >/dev/null 2>&1 || useradd --create-home --shell /bin/bash mensch
echo "::endgroup::"

# Zuerst das Paket, dann erst die Werkzeuge: So fällt auf, wenn es eine Abhängigkeit nicht nennt.
echo "::group::Paket installieren"
if [[ "${alt:-$neu}" == *.AppImage ]]; then
  install -m 755 "$neu" /usr/local/bin/thesarium
else
  paket installieren "${alt:-$neu}"
fi
echo "::endgroup::"
if [[ "$neu" != *.AppImage ]]; then
  fehlend=$(ldd "$(command -v "${alt:+klarwert}" thesarium | head -1)" | grep "not found" || true)
  [ -z "$fehlend" ] || { echo "::error::Dem Paket fehlen Abhängigkeiten: $fehlend"; exit 1; }
fi

echo "::group::Werkzeuge"
bund=gnome-keyring
if [ "${OHNE_SCHLUESSELBUND:-}" = ja ]; then bund=""; fi
if command -v apt-get >/dev/null; then apt-get install -y -q sqlite3 xvfb dbus-x11 $bund xdotool imagemagick procps file
elif command -v dnf >/dev/null; then dnf install -y sqlite xorg-x11-server-Xvfb dbus-daemon dbus-x11 $bund xdotool ImageMagick procps-ng file
else zypper --non-interactive install sqlite3 xorg-x11-server-Xvfb dbus-1 dbus-1-daemon $bund xdotool ImageMagick procps file
fi
echo "::endgroup::"
if [ -z "$bund" ] && command -v gnome-keyring-daemon >/dev/null; then echo "::error::Hier läuft doch ein Schlüsselbund"; exit 1; fi

cat > /tmp/sitzung.sh <<'SITZUNG'
#!/bin/bash
# Eine Anmeldung mit Bildschirm und Schlüsselbund, wie auf einem normalen Desktop.
set -euo pipefail
schritt=$1
export DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/lauf-mensch
mkdir -p -m 700 "$XDG_RUNTIME_DIR"
Xvfb :99 -screen 0 1280x860x24 >/dev/null 2>&1 & bildschirm=$!
printf 'test' | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1 || true
sleep 2
if [ "$schritt" = alt ]; then programm=klarwert name=Klarwert; else programm=thesarium name=Thesarium; fi
$programm >"$BILDER/$schritt.log" 2>&1 & app=$!
ende() { kill "$app" 2>/dev/null || true; sleep 1; kill "$bildschirm" 2>/dev/null || true; }
trap ende EXIT

datenbank() { find "$HOME" -name "$programm.db" 2>/dev/null | head -1 || true; }
kopf() { head -c 15 "$1" 2>/dev/null | tr -d '\0'; }
fertig=nein
for _ in $(seq 60); do
  sleep 1
  kill -0 "$app" 2>/dev/null || { echo "::error::Thesarium hat sich beim Start beendet"; cat "$BILDER/$schritt.log"; exit 1; }
  db=$(datenbank)
  [ -n "$db" ] && [ -s "$db" ] || continue
  if [ "$schritt" = alt ]; then [ "$(kopf "$db")" = "SQLite format 3" ] && fertig=ja
  else [ "$(kopf "$db")" != "SQLite format 3" ] && fertig=ja; fi
  [ "$fertig" = ja ] && break
done
sleep 8
import -window root "$BILDER/$schritt.png" || true
[ "$fertig" = ja ] || { echo "::error::$schritt: Die Datenbank ist nicht im erwarteten Zustand"; ls -laR "$HOME/.config" "$HOME/.local" | head -60; cat "$BILDER/$schritt.log"; exit 1; }
kill -0 "$app" 2>/dev/null || { echo "::error::Thesarium läuft nach dem Start nicht weiter"; exit 1; }
xdotool search --name "$name" >/dev/null || { echo "::error::Es gibt kein Fenster"; exit 1; }
# Ein leeres Fenster hat nur sehr wenige Farben.
farben=$(identify -format %k "$BILDER/$schritt.png")
[ "$farben" -gt 50 ] || { echo "::error::$schritt: Das Fenster bleibt leer ($farben Farben)"; exit 1; }
echo "✓ $schritt: läuft, Fenster gezeichnet ($farben Farben)"
SITZUNG
chmod 755 /tmp/sitzung.sh
# Mit leerer Umgebung, sonst zeigen Angaben wie XDG_CONFIG_HOME auf fremde Ordner.
als_mensch() { runuser -u mensch -- env -i HOME=/home/mensch USER=mensch PATH="$PATH" LANG=C.UTF-8 BILDER="$bilder" "$@"; }

if [ -n "${alt:-}" ]; then
  als_mensch dbus-run-session -- /tmp/sitzung.sh alt
  # An diesen 3 MB lässt sich später erkennen, dass die alten Daten den Umstieg überstanden haben.
  db=$(find /home/mensch -name klarwert.db)
  als_mensch sqlite3 "$db" "create table pruefung (x); insert into pruefung values (randomblob(3000000)); pragma wal_checkpoint(truncate);" >/dev/null
  echo "::group::Aktualisieren"
  paket installieren "$neu"
  echo "::endgroup::"
  ! command -v klarwert >/dev/null || { echo "::error::Klarwert ist neben Thesarium noch installiert"; exit 1; }
fi
als_mensch dbus-run-session -- /tmp/sitzung.sh erster-start
als_mensch dbus-run-session -- /tmp/sitzung.sh zweiter-start
if [ -n "${alt:-}" ]; then
  [ "$(stat -c %s "$(find /home/mensch -name thesarium.db)")" -gt 3000000 ] || { echo "::error::Die Daten der alten Version sind weg"; exit 1; }
  reste=$(find /home/mensch -iname '*klarwert*' || true)
  [ -z "$reste" ] || { echo "::error::Der alte Name ist nach dem Umstieg noch da: $reste"; exit 1; }
  echo "✓ Die Daten der alten Version sind noch da"
fi

als_mensch dbus-run-session -- bash -c "printf test | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1; thesarium --delete-all-data --yes"
reste=$(find /home/mensch -iname '*klarwert*' -o -iname '*thesarium*' || true)
[ -z "$reste" ] || { echo "::error::Nach dem Löschen bleibt etwas übrig: $reste"; exit 1; }
echo "✓ Alle Daten gelöscht, keine Reste"

if [[ "$neu" != *.AppImage ]]; then
  echo "::group::Entfernen"
  paket entfernen thesarium
  echo "::endgroup::"
  ! command -v thesarium >/dev/null || { echo "::error::Das Programm ist nach dem Entfernen noch da"; exit 1; }
  reste=$(find /usr /opt /etc \( -iname '*klarwert*' -o -iname '*thesarium*' \) 2>/dev/null || true)
  [ -z "$reste" ] || { echo "::error::Nach dem Entfernen bleibt etwas übrig: $reste"; exit 1; }
  echo "✓ Entfernt, keine Reste"
fi
