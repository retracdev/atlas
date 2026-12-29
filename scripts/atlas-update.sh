#!/usr/bin/env bash
# Installs a release of Atlas over the running one: the checkout moves to the release's tag, and the
# server and web app come prebuilt from its GitHub release. If the new version does not start, the
# old code, build and database return.
#
#   scripts/atlas-update.sh [version]    install a release by hand (default: the newest)
#
# The app's update button runs a copy of this file in two steps. `prepare` runs inside the server,
# which keeps working. `apply` stops the server, so it runs in a systemd unit of its own.
set -uo pipefail

checkout="${ATLAS_CHECKOUT:-$HOME/atlas}"
base_dir="${ATLAS_BASE_DIR:-$HOME/.atlas}"
unit="${ATLAS_UNIT:-atlas.service}"
url="${ATLAS_URL:-http://127.0.0.1:3773}"
database="${ATLAS_DATABASE:-$base_dir/userdata/statev2.sqlite}"
releases="${ATLAS_RELEASES_URL:-https://github.com/retracdev/atlas/releases}"
start_timeout="${ATLAS_START_TIMEOUT:-240}"
work="$base_dir/atlas/update"
archive=atlas-server.tar.gz

# The server shows the last line of stderr to the user.
fail() {
  echo "$1" >&2
  exit 1
}

vp() {
  local bin
  bin="$(type -P vp || echo "$HOME/.local/share/vite-plus/bin/vp")"
  # Without CI, pnpm stops to ask before it replaces node_modules.
  CI=true "$bin" "$@"
}

prepare() {
  cd "$checkout" || fail "Atlas's folder was not found."
  [[ -z "$(git status --porcelain --untracked-files=no)" ]] ||
    fail "The Atlas folder on the server has edited files. Commit or undo them, then update again."
  git fetch --quiet origin "+refs/tags/$tag:refs/tags/$tag" ||
    fail "Could not download version $version."
  git merge-base --is-ancestor HEAD "$tag" ||
    fail "The Atlas folder on the server has commits that version $version does not include."
  rm -rf "$work/new" && mkdir -p "$work/new" && cd "$work/new" || fail "Could not write to $work."
  local file
  for file in "$archive" "$archive.sha256"; do
    curl --fail --silent --show-error --location --retry 3 --output "$file" \
      "$releases/download/$tag/$file" || fail "Could not download version $version."
  done
  sha256sum --check --status "$archive.sha256" && tar -xzf "$archive" && [[ -f dist/bin.mjs ]] ||
    fail "The download of version $version is damaged. Try again."
}

copy_database() {
  local from="$1" to="$2" suffix
  for suffix in "" -wal -shm; do
    rm -f "$to$suffix"
    [[ ! -e "$from$suffix" ]] || cp -p --reflink=auto "$from$suffix" "$to$suffix" || return 1
  done
}

# Waits until the server answers as version $1, or keeps crashing.
wait_until_running() {
  local deadline=$((SECONDS + start_timeout)) restarts
  while ((SECONDS < deadline)); do
    curl --fail --silent --max-time 5 "$url/.well-known/t3/environment" 2>/dev/null |
      grep -qE "\"serverVersion\": *\"${1//./\\.}\"" && return 0
    restarts="$(systemctl --user show --property NRestarts --value "$unit" 2>/dev/null || echo 0)"
    ((${restarts:-0} < 3)) || return 1
    sleep 1
  done
  return 1
}

install_release() {
  copy_database "$database" "$work/previous.sqlite" &&
    git merge --ff-only --quiet "$tag" &&
    vp install --frozen-lockfile &&
    mv apps/server/dist "$work/previous-dist" &&
    mv "$work/new/dist" apps/server/dist &&
    systemctl --user start "$unit" &&
    wait_until_running "$version"
}

roll_back() {
  systemctl --user stop "$unit"
  git reset --quiet --keep "$previous"
  if [[ -d "$work/previous-dist" ]]; then
    rm -rf apps/server/dist
    mv "$work/previous-dist" apps/server/dist
  fi
  [[ ! -e "$work/previous.sqlite" ]] || copy_database "$work/previous.sqlite" "$database"
  vp install --frozen-lockfile
  printf '{"version":"%s","message":"%s"}\n' "$version" \
    "Version $version could not be installed, so Atlas went back to the version it had." >"$work/failure.json"
  systemctl --user reset-failed "$unit"
  systemctl --user start "$unit"
}

apply() {
  cd "$checkout" || fail "Atlas's folder was not found."
  previous="$(git rev-parse HEAD)" || fail "Atlas's folder is not a Git checkout."
  rm -rf "$work/previous-dist" "$work/previous.sqlite"* "$work/failure.json"
  # The server saves what is running as it stops and resumes it when it next starts.
  systemctl --user stop "$unit"
  if install_release; then
    rm -rf "$work/new" "$work/previous-dist" "$work/previous.sqlite"*
    echo "Atlas is now running version $version."
  else
    roll_back
    fail "Version $version could not be installed, so Atlas went back to the version it had."
  fi
}

# Bash reads a script as it runs, so everything is in functions: `apply` replaces this file.
main() {
  local step=all
  if [[ "${1:-}" == prepare || "${1:-}" == apply ]]; then
    step="$1"
    shift
  fi
  version="${1:-}"
  if [[ -z "$version" ]]; then
    version="$(curl --fail --silent --show-error --location --head --output /dev/null \
      --write-out '%{url_effective}' "$releases/latest")" || fail "Could not find the newest version."
    version="${version##*/v}"
  fi
  [[ "$version" =~ ^[0-9]{4}\.[0-9]{1,2}\.[0-9]+$ ]] || fail "'$version' is not an Atlas version."
  tag="v$version"
  mkdir -p "$work" || fail "Could not write to $work."
  [[ "$step" == apply ]] || prepare
  [[ "$step" == prepare ]] || apply
}

main "$@"
exit
