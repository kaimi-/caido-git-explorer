#!/usr/bin/env bash
# Writes the Markdown description of a plugin release to stdout.
#
#   release-notes.sh <version> <plugin_package.zip> [plugin_package.zip.sig]
#
# Env:
#   HIGHLIGHTS         optional summary paragraph placed at the top
#   GITHUB_REPOSITORY  owner/repo, for commit and compare links (set by Actions)
#
# Changes come from the conventional-commit subjects since the previous version
# tag: `feat` -> Features, `fix` -> Fixes, a `!` after the type -> Breaking.
# Other types (docs, chore, test, ...) and the ci/test/build scopes are
# internal and left to the compare link. A first release has no previous tag, so it lists the README's feature
# summary instead of the whole development history.
set -euo pipefail

version=${1:?usage: release-notes.sh <version> <zip> [sig]}
zip=${2:?usage: release-notes.sh <version> <zip> [sig]}
sig=${3:-}
repo=${GITHUB_REPOSITORY:-}
highlights=${HIGHLIGHTS:-}

# Newest version tag already in this history, other than the one being made.
prev=$(git tag --merged HEAD --list '[0-9]*.[0-9]*.[0-9]*' |
  grep -vxF "$version" | sort -V | tail -n 1 || true)

commit_ref() {
  if [[ -n $repo ]]; then
    printf '[`%s`](https://github.com/%s/commit/%s)' "${1:0:7}" "$repo" "$1"
  else
    printf '`%s`' "${1:0:7}"
  fi
}

print_section() {
  local title=$1
  shift
  (($# == 0)) && return 0
  printf '### %s\n\n' "$title"
  printf '%s\n' "$@"
  printf '\n'
}

if [[ -n $highlights ]]; then
  printf '%s\n\n' "$highlights"
fi

if [[ -z $prev ]]; then
  printf '## Highlights\n\n'
  printf 'First release of Git Explorer.\n\n'
  # The README's "## Features" list, verbatim, without surrounding blank lines.
  awk '
    /^## Features/ { on = 1; next }
    on && /^## / { exit }
    !on { next }
    /^[[:space:]]*$/ { if (started) pending++; next }
    { while (pending > 0) { print ""; pending-- } started = 1; print }
  ' README.md
  printf '\n'
else
  printf "## What's changed\n\n"
  re='^([a-z]+)(\([^)]*\))?(!)?:[[:space:]]*(.+)$'
  breaking=() features=() fixes=()
  while IFS=$'\t' read -r sha subject; do
    [[ $subject =~ $re ]] || continue
    # Copy the groups first: the next =~ overwrites BASH_REMATCH.
    type=${BASH_REMATCH[1]} scope=${BASH_REMATCH[2]} bang=${BASH_REMATCH[3]}
    text=${BASH_REMATCH[4]}
    [[ $scope =~ ^\((ci|test|build)\)$ ]] && continue
    line="- ${text^} ($(commit_ref "$sha"))"
    if [[ -n $bang ]]; then
      breaking+=("$line")
    elif [[ $type == feat ]]; then
      features+=("$line")
    elif [[ $type == fix ]]; then
      fixes+=("$line")
    fi
  done < <(git log --no-merges --format='%H%x09%s' "$prev..HEAD")

  print_section 'Breaking changes' "${breaking[@]}"
  print_section 'Features' "${features[@]}"
  print_section 'Fixes' "${fixes[@]}"
  if ((${#breaking[@]} + ${#features[@]} + ${#fixes[@]} == 0)); then
    printf '_No user-facing changes since %s._\n\n' "$prev"
  fi
  if [[ -n $repo ]]; then
    printf '**Full changelog:** [%s...%s](https://github.com/%s/compare/%s...%s)\n\n' \
      "$prev" "$version" "$repo" "$prev" "$version"
  fi
fi

printf '## Install\n\n'
printf 'Download **`plugin_package.zip`** below, then in Caido open **Settings → Plugins → Install Package** and select it. A **Git Explorer** item appears in the sidebar.\n\n'

printf '## Verify\n\n'
printf -- '- SHA-256 of `plugin_package.zip`: `%s`\n' "$(sha256sum "$zip" | cut -d' ' -f1)"
if [[ -n $sig ]]; then
  printf -- '- `plugin_package.zip.sig`: Ed25519 signature of the package, checked by Caido against the plugin'"'"'s public key.\n'
fi
printf '\n> For authorized security assessments only.\n'
