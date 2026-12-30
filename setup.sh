#!/usr/bin/env bash
#MISE description="Bootstrap Claude Code development environment"
# Auto-detected by GitHub Codespaces (dotfiles) and devcontainer postCreateCommand.
# Also available as: mise run setup, conductor setup, bash setup.sh
set -euo pipefail

DOTFILES_DIR="$(cd "$(dirname "$0")" && pwd)"

cd "$DOTFILES_DIR"
case "${1:-}" in
  ""|--tools-only) ;;
  *) echo "Usage: bash setup.sh [--tools-only]" >&2; exit 2 ;;
esac

export PATH="$HOME/.local/bin:$PATH"
bash scripts/install-mise.sh
mise trust .mise.toml
# A bare install would also try to lock the user's private tools.
mise install --locked node python bun uv
if [[ "${1:-}" == --tools-only ]]; then
  exit 0
fi

# --- Conductor secrets ---
[[ -n "${CONDUCTOR_ROOT_PATH:-}" && -f "$CONDUCTOR_ROOT_PATH/.env" ]] && cp "$CONDUCTOR_ROOT_PATH/.env" "$DOTFILES_DIR/.env"
tool_env="$(mise env -s bash)"
eval "$tool_env"

# Persist mise activation for interactive shells
SHELL_NAME=$(basename "${SHELL:-bash}")
for rc in ~/.bashrc ~/.zshrc; do
  if [[ -f "$rc" ]] && ! grep -q 'mise activate' "$rc"; then
    echo "eval \"\$(mise activate $SHELL_NAME)\"" >> "$rc"
  fi
done

# --- Claude Code ---
if ! command -v claude &>/dev/null; then
  npm install -g @anthropic-ai/claude-code
fi

# --- Reconcile ~/.claude as an independent deploy clone ---
DOTCLAUDE_SOURCE_REPO="$DOTFILES_DIR" "$DOTFILES_DIR/scripts/dotclaude.py" bootstrap

# --- Python deps (core only, optional groups are lazy) ---
uv sync --locked --no-dev --python "$(mise which python)"

echo "dotclaude ready at ~/.claude"
echo "Run 'claude' to start. Authenticate with ANTHROPIC_API_KEY or 'claude login'."
