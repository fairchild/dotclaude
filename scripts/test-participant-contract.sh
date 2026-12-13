#!/usr/bin/env bash
#MISE description="Exercise dotclaude's independent-clone runtime contract"
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tmp="$(mktemp -d)"

fixture_home="$tmp/home"
seed="$tmp/seed"
origin="$tmp/origin.git"
runtime="$fixture_home/.claude"
mkdir -p "$fixture_home" "$seed"

if python3 -c 'import tomllib' >/dev/null 2>&1; then
	PYTHON=(python3)
elif command -v uv >/dev/null 2>&1; then
	PYTHON=(uv run --no-project --python 3.13 python)
else
	echo "FAIL: Python 3.11+ or uv is required" >&2
	exit 1
fi

cleanup() {
	"${PYTHON[@]}" - "$tmp" <<'PY'
import pathlib, shutil, sys
shutil.rmtree(pathlib.Path(sys.argv[1]), ignore_errors=True)
PY
}
trap cleanup EXIT

while IFS= read -r -d '' path; do
	mkdir -p "$seed/$(dirname "$path")"
	cp -pR "$ROOT/$path" "$seed/$path"
done < <(git -C "$ROOT" ls-files --cached --others --exclude-standard -z)
git -C "$seed" init -q -b main
git -C "$seed" config user.name fixture
git -C "$seed" config user.email fixture@example.com
git -C "$seed" add .
git -C "$seed" commit -qm fixture
git clone -q --bare "$seed" "$origin"
git -C "$seed" remote add origin "$origin"

run_cli() {
	HOME="$fixture_home" \
	DOTCLAUDE_SOURCE_REPO="$seed" \
	DOTCLAUDE_RUNTIME="$runtime" \
		"${PYTHON[@]}" "$ROOT/scripts/dotclaude.py" "$@"
}

mkdir -p "$runtime"
printf 'preserve me\n' > "$runtime/local.txt"
run_cli bootstrap
find "$fixture_home/.local/share/dotclaude/migration-backups" -name local.txt \
	-exec grep -l 'preserve me' {} \; | grep -q .
[[ -d "$runtime/.git" && ! -L "$runtime" ]]
[[ "$(git -C "$runtime" branch --show-current)" == main ]]

mkdir -p "$runtime/sessions" "$runtime/uploads"
touch "$runtime/uploads/private.txt" "$runtime/policy-limits.json.signature.json" "$runtime/remote-settings.json.synced-at"
printf '{"private": "not printed"}\n' > "$runtime/sessions/current.json"
printf 'LOCAL_ONLY=not-printed\n' > "$runtime/.env"
mkdir -p \
	"$runtime/chronicle/archive" \
	"$runtime/daemon" \
	"$runtime/jobs" \
	"$runtime/scheduled-tasks"
printf 'generated\n' > "$runtime/.last-cleanup"
printf '{"generated": true}\n' > "$runtime/.last-update-result.json"
printf '{"generated": true}\n' > "$runtime/chronicle/resolved.json"
printf 'generated\n' > "$runtime/daemon.log"
printf '{"local": true}\n' > "$runtime/settings.local.json"
printf '{"backup": true}\n' > "$runtime/settings.json.bak"
printf '{"backup": true}\n' > "$runtime/settings.json.workspaces-backup-2026-01-01T00-00-00Z"

# A fresh checkout with the real manifest works before any provider exists.
run_cli doctor > "$tmp/standalone.log"
grep -q 'Optional skills unavailable: .*wrangler' "$tmp/standalone.log"
run_links() {
	HOME="$fixture_home" "${PYTHON[@]}" "$runtime/scripts/sync-dotagents.py" "$@"
}
run_links audit --strict --links-only > "$tmp/standalone-links.log"
run_links status --links-only | grep 'dotagents ✓'
# The default manifest also passes the full session check without a provider.
run_links audit --strict > "$tmp/standalone-full.log"
run_links status | grep 'dotagents ✓'
[[ ! -e "$fixture_home/.agents" ]]

# Without Git, an ignored source cannot be verified as private. Report the
# missing target normally, even when a session hook has a minimal PATH.
interpreter="$("${PYTHON[@]}" -c 'import sys; print(sys.executable)')"
HOME="$fixture_home" PATH="$tmp/no-tools" "$interpreter" \
	"$runtime/scripts/sync-dotagents.py" audit --links-only > "$tmp/no-git.log"
grep -q 'personal-writing-style | missing target' "$tmp/no-git.log"

# Installing the provider later requires a link. No ecosystem installs here.
shared="$fixture_home/.agents/skills"
mkdir -p "$shared/wrangler"
printf 'fixture\n' > "$shared/wrangler/SKILL.md"
if run_cli doctor > "$tmp/unlinked.log"; then
	echo "FAIL: doctor accepted an unlinked shared skill" >&2
	exit 1
fi
grep -q 'Skill wrangler: missing' "$tmp/unlinked.log"
run_links sync --links-only
[[ "$runtime/skills/wrangler/SKILL.md" -ef "$shared/wrangler/SKILL.md" ]]
run_links sync --links-only | grep '0 linked'
run_cli doctor >/dev/null

mkdir -p "$fixture_home/.agents/skills/orca-cli" "$fixture_home/.agents/skills/orchestration"
ln -s "$fixture_home/.agents/skills/orca-cli" "$runtime/skills/orca-cli"
ln -s "$fixture_home/.agents/skills/orchestration" "$runtime/skills/orchestration"

before_doctor="$(git -C "$runtime" status --porcelain=v1 --ignored=matching)"
doctor_output="$(run_cli doctor)"
after_doctor="$(git -C "$runtime" status --porcelain=v1 --ignored=matching)"
[[ "$before_doctor" == "$after_doctor" ]]
grep -q 'doctor: OK' <<< "$doctor_output"
grep -q 'runtime policy accepts' <<< "$doctor_output"

printf 'unknown\n' > "$runtime/unknown-public.txt"
if run_cli doctor > "$tmp/unknown.log"; then
	echo "FAIL: doctor accepted unknown unignored drift" >&2
	exit 1
fi
grep -q 'unknown unignored runtime drift: 1 path' "$tmp/unknown.log"
rm "$runtime/unknown-public.txt"

printf '\ntracked drift\n' >> "$runtime/README.md"
if run_cli doctor > "$tmp/tracked.log"; then
	echo "FAIL: doctor accepted tracked source drift" >&2
	exit 1
fi
grep -q 'tracked source drift: 1 path' "$tmp/tracked.log"
git -C "$runtime" checkout -- README.md

printf '\nfixture sync\n' >> "$seed/CHANGELOG.md"
git -C "$seed" add CHANGELOG.md
git -C "$seed" commit -qm 'fixture: advance main'
git -C "$seed" push -q origin main
before="$(git -C "$runtime" rev-parse HEAD)"
run_cli sync
after="$(git -C "$runtime" rev-parse HEAD)"
[[ "$before" != "$after" ]]
[[ -f "$runtime/sessions/current.json" && -f "$runtime/.env" ]]
run_cli doctor >/dev/null

run_cli bootstrap >/dev/null
[[ "$(find "$fixture_home/.local/share/dotclaude/migration-backups" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')" == 1 ]]

worktree_runtime="$tmp/worktree-runtime"
mkdir -p "$worktree_runtime"
printf 'gitdir: elsewhere\n' > "$worktree_runtime/.git"
if HOME="$fixture_home" DOTCLAUDE_SOURCE_REPO="$seed" DOTCLAUDE_RUNTIME="$worktree_runtime" \
	"${PYTHON[@]}" "$ROOT/scripts/dotclaude.py" bootstrap > "$tmp/worktree.log"; then
	echo "FAIL: bootstrap accepted a worktree runtime" >&2
	exit 1
fi
grep -q 'refusing to move a registered Git worktree' "$tmp/worktree.log"
[[ -f "$worktree_runtime/.git" ]]

# Provider first. A small independent manifest lets strict audit exercise
# real required and optional entries without installing any external CLI.
fixture_home="$tmp/provider-first"
runtime="$fixture_home/.claude"
shared="$fixture_home/.agents/skills"
mkdir -p "$shared/wrangler" "$shared/required"
printf 'shared\n' > "$shared/wrangler/SKILL.md"
printf 'required\n' > "$shared/required/SKILL.md"
cat > "$seed/dotagents.toml" <<'TOML'
[ecosystem]
required = "example/skills"
[link-to-claude]
wrangler = true
cloudflare = true
required = true
[share-to-agents]
dotclaude-config = true
TOML
"${PYTHON[@]}" "$seed/scripts/sync-dotagents.py" gitignore
git -C "$seed" add dotagents.toml .gitignore
git -C "$seed" commit -qm 'fixture: exercise link states'
git -C "$seed" push -q origin main
run_cli bootstrap
run_links sync --links-only
run_cli doctor
run_links audit --strict > "$tmp/audit.log"
grep -q 'cloudflare | unavailable' "$tmp/audit.log"
run_links status | grep '✓ 4/4 (1 optional unavailable)'
[[ "$shared/dotclaude-config/SKILL.md" -ef "$runtime/skills/dotclaude-config/SKILL.md" ]]

expect_drift() {
	local state="$1"
	if run_cli doctor > "$tmp/doctor.log" || run_links audit --strict > "$tmp/audit.log"; then
		echo "FAIL: expected doctor and audit to reject $state" >&2
		exit 1
	fi
	grep -Fq "$state" "$tmp/doctor.log"
	grep -Fq "$state" "$tmp/audit.log"
	run_links status | grep 'dotagents !'
	if run_links audit --links-only --strict >/dev/null; then exit 1; fi
}

link="$runtime/skills/wrangler"
mv "$shared/wrangler" "$tmp/removed"
expect_drift dangling
if run_links sync --links-only; then exit 1; fi
[[ -L "$link" ]]
mv "$tmp/removed" "$shared/wrangler"
mv "$shared/wrangler/SKILL.md" "$tmp/skill"
expect_drift 'invalid target'
mv "$tmp/skill" "$shared/wrangler/SKILL.md"
rm "$link"
ln -s "$shared/required" "$link"
expect_drift wrong
mv "$shared/wrangler" "$tmp/removed"
ln -s "$link" "$shared/wrangler"
expect_drift cycle
if run_links sync --links-only; then exit 1; fi
[[ "$link/SKILL.md" -ef "$shared/required/SKILL.md" ]]
rm "$shared/wrangler"
mv "$tmp/removed" "$shared/wrangler"
run_links sync --links-only
[[ "$link/SKILL.md" -ef "$shared/wrangler/SKILL.md" ]]
rm "$link"
mkdir "$link"
printf 'keep\n' > "$link/local"
expect_drift conflict
if run_links sync --links-only; then exit 1; fi
grep -q keep "$link/local"
mv "$link" "$tmp/preserved"
ln -s "$shared/./wrangler" "$link"
run_cli doctor >/dev/null
run_links audit --strict >/dev/null
run_links sync --links-only
[[ "$(readlink "$link")" == "$shared/./wrangler" ]]

rm "$runtime/skills/required"
mv "$shared/required" "$tmp/required"
expect_drift 'missing target'
if run_links sync --links-only; then exit 1; fi

printf 'OK: dotclaude participant contract passed\n'
