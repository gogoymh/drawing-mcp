#!/bin/sh
# Checks that this repository sits on GitHub as a private repository, in step with the local branches.
# Read-only: it never pushes, fetches or changes a setting. Needs the network, git and gh.
#
#   sh scripts/check-remote.sh private    the repository is private and hidden from signed-out visitors
#   sh scripts/check-remote.sh synced     main and the work branch are the same commits here and there
#   sh scripts/check-remote.sh front      the repository's front page shows the README and the code
#   sh scripts/check-remote.sh autopush   a merge can be pushed without a prompt, as Preconquer pushes
#   sh scripts/check-remote.sh secrets    no key, token or private key in anything that was pushed
#   sh scripts/check-remote.sh ci         GitHub ran npm test on the commit checked out here, and Node 18 and 22 passed
#                                         (fails at once while test.yml does not run on push)
set -u
PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH
cd "$(dirname "$0")/.." || exit 2

say() { echo "check-remote: $*" >&2; }
fail() { say "FAIL: $*"; exit 1; }
pass() { say "ok: $*"; exit 0; }

# Git as Preconquer runs it for a push: a password or passphrase prompt fails instead of waiting.
quiet_git() { GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=20" git "$@"; }

url=$(git remote get-url origin 2>/dev/null) || fail "no remote named origin"
slug=$(printf '%s' "$url" | sed -E 's#^(git@github\.com:|ssh://git@github\.com/|https://github\.com/)##; s#\.git$##')
case "$slug" in
  */*) ;;
  *) fail "origin is not a GitHub repository: $url" ;;
esac

# The branches that go to the remote: main and the work branch missions merge into (preconquer-<login>).
branches=$(git for-each-ref --format='%(refname:short)' refs/heads | grep -E '^(main|preconquer(-.+)?)$')
work=$(printf '%s\n' "$branches" | grep -E '^preconquer' | head -1)
[ -n "$work" ] || fail "no local work branch (preconquer-<login>)"

remote_sha() { quiet_git ls-remote origin "refs/heads/$1" | cut -f1; }

case "${1:-}" in
  private)
    command -v gh >/dev/null || fail "the GitHub CLI (gh) was not found"
    visibility=$(gh repo view "$slug" --json visibility -q .visibility 2>&1) || fail "gh could not read $slug: $visibility"
    [ "$visibility" = "PRIVATE" ] || fail "$slug is $visibility, not PRIVATE"
    # A signed-out visitor: curl sends no sign-in of ours. GitHub answers 404 for a private repository.
    code=000
    for try in 1 2 3; do
      code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://github.com/$slug")
      [ "$code" = "404" ] && break
      say "signed-out request got $code (try $try of 3)"
      sleep 3
    done
    [ "$code" = "404" ] || fail "a signed-out visitor got $code for https://github.com/$slug, expected 404"
    pass "$slug is PRIVATE and answers 404 to a signed-out visitor"
    ;;

  synced)
    # A push of a merge made a moment ago may still be on its way: look up to three times.
    for try in 1 2 3; do
      behind=""
      for branch in $branches; do
        here=$(git rev-parse "refs/heads/$branch")
        there=$(remote_sha "$branch")
        [ "$here" = "$there" ] || behind="$behind $branch(local ${here%"${here#???????}"}, remote ${there:-none})"
      done
      [ -z "$behind" ] && pass "origin has the same commits as local: $(echo $branches)"
      say "not in step yet (try $try of 3):$behind"
      sleep 5
    done
    fail "origin differs from local:$behind"
    ;;

  front)
    command -v gh >/dev/null || fail "the GitHub CLI (gh) was not found"
    default=$(gh repo view "$slug" --json defaultBranchRef -q .defaultBranchRef.name 2>&1) || fail "gh could not read $slug: $default"
    [ -n "$default" ] || fail "$slug has no default branch"
    listing=$(gh api "repos/$slug/contents/?ref=$default" -q '.[].name' 2>&1) || fail "could not list the default branch '$default': $listing"
    for name in README.md package.json src test; do
      printf '%s\n' "$listing" | grep -qx "$name" || fail "the default branch '$default' shows no $name on the front page"
    done
    title=$(gh api "repos/$slug/readme" -H "Accept: application/vnd.github.raw" 2>/dev/null | grep -m1 '^# ')
    [ "$title" = "$(grep -m1 '^# ' README.md)" ] || fail "the front page README starts with '$title', not this README's title"
    pass "the front page of $slug shows '$default' with the README and the code"
    ;;

  autopush)
    for branch in $branches; do
      tracked=$(git rev-parse --abbrev-ref --symbolic-full-name "$branch@{upstream}" 2>/dev/null)
      [ "$tracked" = "origin/$branch" ] || fail "$branch tracks '${tracked:-nothing}', not origin/$branch"
    done
    # What Preconquer runs after a merge, as a dry run: nothing is sent, but the remote must accept who we are.
    said=$(quiet_git push --dry-run --porcelain origin "refs/heads/$work:refs/heads/$work" 2>&1) || fail "a push of $work would not go through: $said"
    pass "$(echo $branches) track origin, and a push of $work goes through without a prompt"
    ;;

  secrets)
    pattern='sk-ant-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
    # The scan must be able to catch a token, or passing means nothing. The sample is put together here so
    # that this file holds none.
    printf 'gh%s_%s\n' p abcdefghijklmnopqrstuvwxyz0123 | grep -qE "$pattern" || fail "the scan does not catch a sample token"
    commits=HEAD
    for branch in $branches; do
      there=$(remote_sha "$branch")
      [ -n "$there" ] || fail "origin has no $branch"
      git cat-file -e "$there^{commit}" 2>/dev/null || fail "origin/$branch is at $there, a commit this clone lacks"
      commits="$commits $there"
    done
    hits=$(git log -p --no-color $commits | grep -nE "$pattern" | head -5)
    [ -z "$hits" ] || fail "something that looks like a key or token is in the pushed history: $hits"
    files=$(git log --name-only --format= $commits | sort -u | grep -Ei '(^|/)(\.env(\..*)?|id_rsa|id_ed25519|credentials?(\.json)?)$|\.(pem|p12|key)$')
    [ -z "$files" ] || fail "files that usually hold secrets are in the pushed history: $(echo $files)"
    pass "no key, token or private key in $(git rev-list --count $commits) commits"
    ;;

  ci)
    grep -q '^on: push$' "$(dirname "$0")/../.github/workflows/test.yml" 2>/dev/null \
      || fail "CI is off: .github/workflows/test.yml does not run on push"
    command -v gh >/dev/null || fail "the GitHub CLI (gh) was not found"
    sha=$(git rev-parse HEAD)
    short=${sha%"${sha#???????}"}
    # A push made a moment ago may not be listed yet (wait a minute), and its run takes a few minutes (wait 15).
    try=0
    while :; do
      try=$((try + 1))
      run=$(gh run list -R "$slug" --commit "$sha" --json databaseId,status,conclusion,workflowName \
        -q '[.[] | select(.workflowName == "test")][0] // empty | "\(.databaseId) \(.status) \(.conclusion)"' 2>&1) \
        || fail "gh could not list the runs of $slug: $run"
      set -- $run
      id=${1:-} status=${2:-} conclusion=${3:-}
      [ "$status" = "completed" ] && break
      if [ -z "$id" ]; then
        [ "$try" -lt 4 ] || fail "GitHub has no run of the test workflow for $short: push this commit first"
        say "no run for $short yet (try $try of 4)"
      else
        [ "$try" -lt 60 ] || fail "run $id for $short is still $status after 15 minutes"
        say "run $id for $short is $status (try $try of 60)"
      fi
      sleep 15
    done
    jobs=$(gh run view "$id" -R "$slug" --json jobs -q '.jobs[] | "\(.databaseId) \(.name)=\(.conclusion)"' 2>&1) || fail "gh could not read run $id: $jobs"
    for node in 18 22; do
      printf '%s\n' "$jobs" | grep -q " Node $node=success$" && continue
      # A job GitHub never started (billing, no runner) has no log: the reason is in its annotation.
      job=$(printf '%s\n' "$jobs" | grep -m1 " Node $node=" | cut -d' ' -f1)
      why=$([ -n "$job" ] && gh api "repos/$slug/check-runs/$job/annotations" -q '.[0].message' 2>/dev/null)
      fail "Node $node did not pass on $short${why:+, GitHub says: $why} https://github.com/$slug/actions/runs/$id"
    done
    [ "$conclusion" = "success" ] || fail "run $id for $short ended as $conclusion: https://github.com/$slug/actions/runs/$id"
    pass "npm test passed on Node 18 and Node 22 for $short: https://github.com/$slug/actions/runs/$id"
    ;;

  *)
    echo "usage: sh scripts/check-remote.sh private|synced|front|autopush|secrets|ci" >&2
    exit 2
    ;;
esac
