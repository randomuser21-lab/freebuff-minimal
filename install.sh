#!/bin/sh

# Install the freebuff-minimal fork.
#
#   curl -fsSL https://raw.githubusercontent.com/randomuser21-lab/freebuff-minimal/main/install.sh | sh
#
# This script only ever uses the fork repository below. It never talks to the
# upstream npm package or codebuff.com release servers. To update, re-run the
# same command; there is no automatic update check.

set -eu

REPO="${FREEBUFF_FORK_REPO:-randomuser21-lab/freebuff-minimal}"
REF="${FREEBUFF_REF:-main}"
INSTALL_DIR="${FREEBUFF_INSTALL_DIR:-${HOME:-}/.local/bin}"
VERSION="${FREEBUFF_VERSION:-}"

info() {
  printf '%s\n' "$*"
}

fail() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || fail "$1 is required but was not found."
}

detect_target() {
  uname_s=$(uname -s 2>/dev/null || true)
  uname_m=$(uname -m 2>/dev/null || true)

  case "$uname_s" in
    Linux*) os=linux ;;
    Darwin*) os=darwin ;;
    *)
      fail "unsupported operating system: $uname_s (supported: Linux, macOS)"
      ;;
  esac

  case "$uname_m" in
    x86_64|amd64) arch=x64 ;;
    arm64|aarch64) arch=arm64 ;;
    *)
      fail "unsupported architecture: $uname_m (supported: x64, arm64)"
      ;;
  esac

  target="$os-$arch"

  # Older Intel CPUs need the baseline build. Honour an explicit override too.
  if [ -n "${FREEBUFF_BINARY_TARGET:-}" ]; then
    target="$FREEBUFF_BINARY_TARGET"
  elif [ "$target" = "linux-x64" ] && [ -r /proc/cpuinfo ]; then
    if ! grep -qw avx2 /proc/cpuinfo 2>/dev/null; then
      target="linux-x64-baseline"
    fi
  elif [ "$target" = "darwin-x64" ] && command -v sysctl >/dev/null 2>&1; then
    avx2="$(sysctl -n hw.optional.avx2_0 2>/dev/null || printf '1')"
    if [ "$avx2" = "0" ]; then
      target="darwin-x64-baseline"
    fi
  fi

  case "$target" in
    linux-x64|linux-x64-baseline|linux-arm64|darwin-x64|darwin-x64-baseline|darwin-arm64)
      ;;
    *)
      fail "unsupported binary target: $target"
      ;;
  esac

  printf '%s\n' "$target"
}

sha256_file() {
  file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$file" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$file" | awk '{print $1}'
  else
    need openssl
    openssl dgst -sha256 "$file" | awk '{print $NF}'
  fi
}

download_release() {
  archive="$1"
  asset="freebuff-$TARGET.tar.gz"

  need curl
  tag=""
  if [ -n "$VERSION" ]; then
    version="${VERSION#freebuff-v}"
    version="${version#v}"
    tag="freebuff-v$version"
  else
    tags="$(curl -fsSL "https://api.github.com/repos/$REPO/releases?per_page=30" 2>/dev/null \
      | grep -o '"tag_name"[[:space:]]*:[[:space:]]*"[^"]*"' \
      | sed 's/.*"\([^"]*\)"$/\1/' || true)"
    tag="$(printf '%s\n' "$tags" | grep '^freebuff-v' | head -n 1 || true)"
  fi

  [ -n "$tag" ] || return 1

  url="https://github.com/$REPO/releases/download/$tag/$asset"
  info "Trying fork release asset: $url"
  if ! curl -fsSL --retry 2 -o "$archive" "$url"; then
    info "Fork release asset $asset is not available."
    return 1
  fi

  # Release assets must be accompanied by a sha256 sidecar. If it is missing,
  # treat the asset as unusable and fall back to building the fork from source.
  if ! curl -fsSL --retry 1 -o "$archive.sha256" "$url.sha256" 2>/dev/null; then
    info "Fork release asset $asset has no sha256 sidecar; ignoring it."
    return 1
  fi

  expected="$(awk '{print $1}' "$archive.sha256")"
  case "$expected" in
    ''|*[!0-9a-fA-F]*) fail "invalid sha256 for $asset" ;;
  esac
  if [ "${#expected}" -ne 64 ]; then
    fail "invalid sha256 for $asset"
  fi
  actual="$(sha256_file "$archive")"
  if [ "$expected" != "$actual" ]; then
    fail "checksum mismatch for $asset"
  fi
  info "Verified sha256 for $asset"
  return 0
}

archive_entries_are_safe() {
  archive="$1"
  entries="$(tar -tzf "$archive" 2>/dev/null)" || return 1
  [ -n "$entries" ] || return 1
  printf '%s\n' "$entries" | while IFS= read -r entry; do
    case "$entry" in
      freebuff|tree-sitter.wasm|./freebuff|./tree-sitter.wasm) ;;
      *) exit 1 ;;
    esac
  done
}

install_from_archive() {
  archive="$1"
  work="$2"
  need tar

  if ! archive_entries_are_safe "$archive"; then
    info "Fork release archive contains unexpected entries; ignoring it."
    return 1
  fi

  extract_dir="$work/extract"
  mkdir -p "$extract_dir"
  if ! tar -xzf "$archive" -C "$extract_dir"; then
    info "Could not extract the fork release archive."
    return 1
  fi

  if [ ! -f "$extract_dir/freebuff" ] || [ ! -f "$extract_dir/tree-sitter.wasm" ]; then
    info "Fork release archive is missing freebuff or tree-sitter.wasm."
    return 1
  fi

  found_binary="$extract_dir/freebuff"
  found_wasm="$extract_dir/tree-sitter.wasm"
  return 0
}

bun_version_of() {
  "$1" --version 2>/dev/null | head -n 1 | tr -d '\r'
}

resolve_bun() {
  candidate="$1"
  [ -n "$candidate" ] || return 1
  if [ ! -x "$candidate" ]; then
    candidate="$(command -v "$candidate" 2>/dev/null || true)"
    [ -n "$candidate" ] && [ -x "$candidate" ] || return 1
  fi
  actual="$(bun_version_of "$candidate" || true)"
  if [ -n "$required_bun" ] && [ "$actual" != "$required_bun" ]; then
    return 1
  fi
  BUN_BIN="$candidate"
  return 0
}

ensure_bun() {
  required_bun="$1"

  if [ -n "${FREEBUFF_BUN:-}" ]; then
    if ! resolve_bun "$FREEBUFF_BUN"; then
      fail "FREEBUFF_BUN must point to a Bun ${required_bun:-} executable: $FREEBUFF_BUN"
    fi
    info "Using Bun $(bun_version_of "$BUN_BIN") ($BUN_BIN)"
    return 0
  fi

  if resolve_bun "$(command -v bun 2>/dev/null || true)"; then
    info "Using Bun $(bun_version_of "$BUN_BIN") ($BUN_BIN)"
    return 0
  fi

  if [ -n "${HOME:-}" ] && resolve_bun "$HOME/.bun/bin/bun"; then
    info "Using Bun $(bun_version_of "$BUN_BIN") ($BUN_BIN)"
    return 0
  fi

  need curl
  need bash
  need unzip
  bun_home="$work/bun"
  mkdir -p "$bun_home"

  if [ -n "$required_bun" ]; then
    info "Installing Bun $required_bun for the build (repository pins .bun-version)..."
    curl -fsSL https://bun.sh/install \
      | BUN_INSTALL="$bun_home" PATH="$bun_home/bin:$PATH" bash -s -- "bun-v$required_bun" \
      || fail "could not install Bun $required_bun"
  else
    info "Installing Bun for the build..."
    curl -fsSL https://bun.sh/install \
      | BUN_INSTALL="$bun_home" PATH="$bun_home/bin:$PATH" bash \
      || fail "could not install Bun"
  fi

  BUN_BIN="$bun_home/bin/bun"
  [ -x "$BUN_BIN" ] || fail "Bun installation failed."
  info "Using Bun $(bun_version_of "$BUN_BIN") ($BUN_BIN)"
}

build_from_source() {
  work="$1"
  need tar

  if [ -n "${FREEBUFF_SOURCE_DIR:-}" ]; then
    [ -d "$FREEBUFF_SOURCE_DIR/freebuff/cli" ] || fail "FREEBUFF_SOURCE_DIR is not a freebuff checkout: $FREEBUFF_SOURCE_DIR"
    source_root="$FREEBUFF_SOURCE_DIR"
  else
    need curl
    tarball="$work/source.tar.gz"
    info "No fork release asset found; building from source ($REPO@$REF)..."
    curl -fsSL --retry 2 -o "$tarball" \
      "https://codeload.github.com/$REPO/tar.gz/$REF" \
      || fail "could not download the fork source"
    source_dir="$work/source"
    mkdir -p "$source_dir"
    tar -xzf "$tarball" -C "$source_dir"
    source_root=""
    for candidate in "$source_dir"/*; do
      if [ -d "$candidate/freebuff/cli" ]; then
        source_root="$candidate"
        break
      fi
    done
    [ -n "$source_root" ] || fail "downloaded source archive did not contain freebuff/cli"
  fi

  if [ -z "$VERSION" ]; then
    VERSION="$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
      "$source_root/freebuff/cli/release/package.json" | head -n 1 || true)"
  fi
  [ -n "$VERSION" ] || VERSION="0.0.0-fork"

  required_bun="$(sed -n '1p' "$source_root/.bun-version" 2>/dev/null | tr -d '[:space:]' || true)"
  ensure_bun "$required_bun"

  info "Building freebuff $VERSION from $REPO@$REF..."
  (
    cd "$source_root"
    PATH="$(dirname "$BUN_BIN"):$PATH"
    export PATH
    # A compiled binary embeds NEXT_PUBLIC_* at build time and refuses to boot
    # without these values. Keep them overridable for custom fork builds.
    NEXT_PUBLIC_CB_ENVIRONMENT="${NEXT_PUBLIC_CB_ENVIRONMENT:-prod}"
    NEXT_PUBLIC_CODEBUFF_APP_URL="${NEXT_PUBLIC_CODEBUFF_APP_URL:-https://www.codebuff.com}"
    NEXT_PUBLIC_SUPPORT_EMAIL="${NEXT_PUBLIC_SUPPORT_EMAIL:-support@freebuff.com}"
    NEXT_PUBLIC_POSTHOG_API_KEY="${NEXT_PUBLIC_POSTHOG_API_KEY:-ci-not-a-key}"
    NEXT_PUBLIC_POSTHOG_HOST_URL="${NEXT_PUBLIC_POSTHOG_HOST_URL:-https://us.i.posthog.com}"
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY="${NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY:-ci-not-a-key}"
    NEXT_PUBLIC_STRIPE_CUSTOMER_PORTAL="${NEXT_PUBLIC_STRIPE_CUSTOMER_PORTAL:-https://billing.stripe.com/p/login/test}"
    NEXT_PUBLIC_WEB_PORT="${NEXT_PUBLIC_WEB_PORT:-3000}"
    export NEXT_PUBLIC_CB_ENVIRONMENT NEXT_PUBLIC_CODEBUFF_APP_URL \
      NEXT_PUBLIC_SUPPORT_EMAIL NEXT_PUBLIC_POSTHOG_API_KEY \
      NEXT_PUBLIC_POSTHOG_HOST_URL NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY \
      NEXT_PUBLIC_STRIPE_CUSTOMER_PORTAL NEXT_PUBLIC_WEB_PORT
    "$BUN_BIN" install --frozen-lockfile
    "$BUN_BIN" freebuff/cli/build.ts "$VERSION"
  )

  found_binary="$source_root/cli/bin/freebuff"
  found_wasm="$source_root/cli/bin/tree-sitter.wasm"
  [ -f "$found_binary" ] || fail "build did not produce cli/bin/freebuff"
  [ -f "$found_wasm" ] || fail "build did not produce cli/bin/tree-sitter.wasm"
  return 0
}

main() {
  [ -n "${HOME:-}" ] || [ -n "${FREEBUFF_INSTALL_DIR:-}" ] || fail "HOME is not set."
  TARGET="$(detect_target)"
  work="$(mktemp -d "${TMPDIR:-/tmp}/freebuff-install.XXXXXX")"
  staged_binary=""
  staged_wasm=""
  cleanup() {
    if [ -n "$staged_binary" ]; then rm -f "$staged_binary" || true; fi
    if [ -n "$staged_wasm" ]; then rm -f "$staged_wasm" || true; fi
    rm -rf "$work" || true
  }
  trap cleanup EXIT
  trap 'exit 1' HUP INT TERM

  info "Installing freebuff fork ($TARGET) from $REPO"

  found_binary=""
  found_wasm=""
  if command -v curl >/dev/null 2>&1 && download_release "$work/release.tar.gz"; then
    if ! install_from_archive "$work/release.tar.gz" "$work"; then
      found_binary=""
      found_wasm=""
      info "Falling back to source build."
    fi
  else
    info "No usable fork release asset found; falling back to source build."
  fi

  if [ -z "$found_binary" ]; then
    build_from_source "$work"
  fi

  mkdir -p "$INSTALL_DIR"
  staged_binary="$INSTALL_DIR/.freebuff.install.$$"
  staged_wasm="$INSTALL_DIR/.tree-sitter.wasm.install.$$"
  cp "$found_binary" "$staged_binary"
  chmod 0755 "$staged_binary"
  cp "$found_wasm" "$staged_wasm"
  chmod 0644 "$staged_wasm"
  mv -f "$staged_binary" "$INSTALL_DIR/freebuff"
  staged_binary=""
  mv -f "$staged_wasm" "$INSTALL_DIR/tree-sitter.wasm"
  staged_wasm=""

  info "Installed $INSTALL_DIR/freebuff"
  info "Installed $INSTALL_DIR/tree-sitter.wasm"

  case ":$PATH:" in
    *":$INSTALL_DIR:"*) ;;
    *)
      info ""
      info "Add $INSTALL_DIR to your PATH:"
      info "  export PATH=\"$INSTALL_DIR:\$PATH\""
      ;;
  esac

  info ""
  info "Freebuff does not auto-update. To update, re-run this installer command."
}

main "$@"
