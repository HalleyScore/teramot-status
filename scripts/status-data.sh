#!/usr/bin/env bash
# Reads and saves the check history kept on the `status-data` branch.
#
#   status-data.sh restore <remote> <data-dir>
#   status-data.sh save    <remote> <data-dir>
#
# With GH_TOKEN set, git authenticates to github.com with it. The token stays
# in this process's environment: never in a URL, an argument or .git/config.
set -euo pipefail

cmd=$1 remote=$2 dir=$3
branch=status-data

# Everything in <data-dir> is published on status.teramot.com. Restoring only
# the files check.mjs writes keeps anything else pushed to the branch off the
# site.
allowed='^(checks/[0-9]{4}-[0-9]{2}\.ndjson|(history|sla|status|detected-incidents)\.json)$'

if [ -n "${GH_TOKEN:-}" ]; then
  auth=$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')
  if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$auth"; fi
  export GIT_CONFIG_COUNT=1
  export GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
  export GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $auth"
fi

# `save` force-pushes over the only copy of the SLA history. So "couldn't
# read it" must fail the run, never fall through to "start fresh".
restore() {
  mkdir -p "$dir"
  local rc=0 entry mode path
  git ls-remote --exit-code --heads "$remote" "refs/heads/$branch" >/dev/null || rc=$?
  if [ "$rc" -eq 2 ]; then
    echo "No $branch branch yet; starting fresh history."
    return
  elif [ "$rc" -ne 0 ]; then
    echo "::error::Could not reach the remote to read $branch (exit $rc)"
    exit 1
  fi

  git fetch -q --depth=1 "$remote" "refs/heads/$branch"
  while IFS= read -r -d '' entry; do
    mode=${entry%% *}
    path=${entry#*$'\t'}
    # Regular files only: the Pages upload follows symlinks, so one pointing
    # outside <data-dir> would publish its target.
    if [[ $mode == 100644 && $path =~ $allowed ]]; then
      mkdir -p "$(dirname "$dir/$path")"
      git cat-file blob "FETCH_HEAD:$path" >"$dir/$path"
    else
      printf '::warning::Ignored an unexpected entry on %s: %s %q\n' "$branch" "$mode" "$path"
    fi
  done < <(git ls-tree -r -z FETCH_HEAD)

  test -s "$dir/history.json" || { echo "::error::$branch exists but has no history.json"; exit 1; }
}

# One commit, force-pushed, so the branch never grows.
save() {
  cd "$dir"
  git init -q -b "$branch"
  git config user.name "github-actions[bot]"
  git config user.email "41898273+github-actions[bot]@users.noreply.github.com"
  git add -A
  git commit -qm "Status check $(date -u +%FT%TZ)"
  git push -qf "$remote" "$branch"
  rm -rf .git
}

case $cmd in
  restore | save) "$cmd" ;;
  *) echo "Unknown command: $cmd" >&2; exit 2 ;;
esac
