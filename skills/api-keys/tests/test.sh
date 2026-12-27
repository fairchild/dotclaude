#!/usr/bin/env bash
# Exercises with-keys against a stand-in for macOS `security` that keeps items in a directory.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
with_keys=$here/../scripts/with-keys
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin" "$tmp/items"

cat >"$tmp/bin/security" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_ROOT/argv"
[ -z "${FAKE_LOCKED:-}" ] || exit 36
if [ "$1" = -i ]; then
  read -r line
  name=${line#* -a }; name=${name%% *}
  value=${line##* -w \"}; printf %s "${value%\"}" >"$FAKE_ROOT/items/$name"
  exit 0
fi
item=$FAKE_ROOT/items/$5
[ -f "$item" ] || exit 44
case $1 in
  find-generic-password) cat "$item"; echo ;;
  delete-generic-password) rm "$item" ;;
esac
FAKE
chmod +x "$tmp/bin/security"
export FAKE_ROOT=$tmp PATH="$tmp/bin:$PATH"
unset CLAUDE_CODE_REMOTE

fail() { echo "FAIL: $*" >&2; exit 1; }
expect() { [ "$2" = "$3" ] || fail "$1: expected '$2', got '$3'"; }
refuses() { local label=$1; shift; if "$@" >"$tmp/out" 2>&1; then fail "$label: should have failed"; fi; }

long=sk-proj-$(printf 'aB3_%.0s' {1..45})
cat >"$tmp/env" <<ENV
# comment
PLAIN_KEY=old
PLAIN_KEY=$long
export QUOTED_KEY="two-words" # note
SINGLE_KEY='single'
EMPTY_KEY=
ODD_KEY="a b"
NOT_PLAIN_KEY=other
ENV

out=$("$with_keys" import "$tmp/env" PLAIN_KEY QUOTED_KEY SINGLE_KEY ABSENT_KEY)
[[ $out == *"no ABSENT_KEY in"* ]] || fail "import: missing key not reported"
[[ $out != *"$long"* ]] || fail "import printed a key"
expect "long key" "$long" "$("$with_keys" run PLAIN_KEY -- printenv PLAIN_KEY)"
expect "quoted key" two-words "$("$with_keys" run QUOTED_KEY SINGLE_KEY -- printenv QUOTED_KEY)"
expect "single-quoted key" single "$("$with_keys" run SINGLE_KEY -- printenv SINGLE_KEY)"
expect "exported wins" mine "$(PLAIN_KEY=mine "$with_keys" run PLAIN_KEY -- printenv PLAIN_KEY)"
expect "arguments kept" "a b|c" "$("$with_keys" run SINGLE_KEY -- printf '%s|%s' 'a b' c)"
! grep -q "$long" "$tmp/argv" || fail "a key reached the process arguments"

refuses "empty value" "$with_keys" import "$tmp/env" EMPTY_KEY
refuses "value with a space" "$with_keys" import "$tmp/env" ODD_KEY
refuses "nothing imported" "$with_keys" import "$tmp/env" ABSENT_KEY
refuses "unsaved key" "$with_keys" run ABSENT_KEY -- touch "$tmp/ran"
grep -q "with-keys set ABSENT_KEY" "$tmp/out" || fail "unsaved key: no way forward given"
[ ! -e "$tmp/ran" ] || fail "command ran without its key"
refuses "no command" "$with_keys" run PLAIN_KEY --
refuses "bad name" "$with_keys" run 'A;B' -- true
refuses "set without a terminal" "$with_keys" set PLAIN_KEY </dev/null
FAKE_LOCKED=1 refuses "locked Keychain" "$with_keys" run PLAIN_KEY -- true
grep -q unlock-keychain "$tmp/out" || fail "locked Keychain: reason not given"

"$with_keys" check PLAIN_KEY >/dev/null || fail "check: saved key reported missing"
"$with_keys" remove PLAIN_KEY >/dev/null
refuses "check after remove" "$with_keys" check PLAIN_KEY

expect "cloud placeholder" proxy-managed "$(CLAUDE_CODE_REMOTE=true "$with_keys" run ABSENT_KEY -- printenv ABSENT_KEY)"
[[ $("$with_keys" --help) == *"with-keys run NAME"* ]] || fail "help"
echo "with-keys: all checks passed"
