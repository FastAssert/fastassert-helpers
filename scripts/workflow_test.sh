#!/usr/bin/env bash
# Invariants of the npm publish workflow for @fastassert/mcp-test (cli#98). The package is built
# and tested in a job with no OIDC token; only the publish job may hold id-token: write, and it
# runs no repository code: it publishes the tarball the build job made, without scripts.
# Run: bash scripts/workflow_test.sh (CI runs it in the workflows job).
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WF="$ROOT/.github/workflows"
PUB="$WF/npm-publish.yml"
passed=0 failed=0

# fail marks the running test failed; a test fails if any check in it fails, not only its last.
fail() { FAILED=1; printf '  FAIL  %s\n' "$1"; shift; [ $# -gt 0 ] && printf '        %s\n' "$@"; return 1; }
need() { [ -f "$1" ] || fail "missing $1"; }
# block FILE KEY: a top-level key's block, comments kept.
block() { awk -v k="$2:" '$0 == k { on = 1; print; next } on && /^[^ #]/ { exit } on { print }' "$1"; }
# jobs FILE: "job<TAB>line" for every line inside jobs:, comments stripped.
jobs() { awk '/^jobs:/ { on = 1; next } on && /^[^ #]/ { exit } on && /^  [A-Za-z0-9_-]+:[ \t]*(#.*)?$/ { j = $1; sub(":.*", "", j); next } on && j != "" { l = $0; sub(/[ \t]+#.*$/, "", l); if (l ~ /^[ \t]*#/) next; print j "\t" l }' "$1"; }
job() { jobs "$PUB" | awk -F '\t' -v j="$1" '$1 == j { print $2 }'; }
strip() { sed 's/[[:space:]]*#.*//' | grep -v '^[[:space:]]*$'; }

test_trigger_is_release_published_only() {
  need "$PUB" || return 1
  [ "$(block "$PUB" on | strip)" = "$(printf 'on:\n  release:\n    types: [published]')" ] \
    || fail "npm-publish.yml on: must be exactly release: types: [published]" "$(block "$PUB" on)"
}
test_workflow_permissions_are_read_only() {
  local f
  for f in "$WF"/*.yml; do
    [ "$(block "$f" permissions | strip)" = "$(printf 'permissions:\n  contents: read')" ] \
      || fail "$f: workflow permissions must be exactly contents: read" "$(block "$f" permissions)"
  done
}
test_no_pull_request_target() {
  ! grep -rn 'pull_request_target' "$WF" || fail "pull_request_target is not allowed"
}
test_jobs_are_build_and_publish() {
  need "$PUB" || return 1
  [ "$(jobs "$PUB" | cut -f1 | sort -u | tr '\n' ' ')" = "build publish " ] || fail "npm-publish.yml jobs must be exactly build and publish" "$(jobs "$PUB" | cut -f1 | sort -u)"
}
test_both_jobs_run_only_on_the_public_repo() {
  need "$PUB" || return 1
  local j want="    if: github.event.repository.visibility == 'public' && github.repository == 'FastAssert/fastassert-helpers' && startsWith(github.event.release.tag_name, 'mcp-test-v')"
  for j in build publish; do
    job "$j" | grep -qxF "$want" || fail "job $j must start with: $want"
  done
}
test_id_token_only_in_publish() {
  local f
  for f in "$WF"/*.yml; do
    [ "$f" = "$PUB" ] && continue
    ! grep -nE '^[^#]*id-token' "$f" || fail "$f: id-token outside npm-publish.yml"
  done
  ! job build | grep -E 'id-token' || fail "the build job must not hold id-token"
  job publish | grep -qxE '      id-token: write' || fail "the publish job needs id-token: write"
  job publish | grep -qxE '    environment: npm' || fail "the publish job must use environment npm"
}
test_publish_runs_no_repo_code() {
  local bad
  bad="$(job publish | grep -nE 'actions/checkout|npm (ci|install|run|exec|test)|npx |node scripts|bash scripts|sh scripts|cache:')"
  [ -z "$bad" ] || fail "the publish job must not check out, install, run or cache repo code" "$bad"
  local step
  # The one step that runs npm publish, from its "- " line to the next step.
  step="$(job publish | awk '/^      - / { if (s ~ /npm publish "/) { print s; f = 1; exit } s = "" } { s = s $0 "\n" } END { if (!f && s ~ /npm publish "/) print s }')"
  [ "$(job publish | grep -c 'npm publish "')" = 1 ] || fail "exactly one npm publish line"
  printf '%s' "$step" | grep -qxF "        if: vars.NPM_PUBLISH == 'true'" || fail "the npm publish step must be gated on vars.NPM_PUBLISH"
  printf '%s' "$step" | grep -qE -- '--ignore-scripts' || fail "npm publish must pass --ignore-scripts"
  printf '%s' "$step" | grep -qE -- '--provenance' || fail "npm publish must pass --provenance"
}
# npm reads a bare `dir/file.tgz` as GitHub shorthand (`user/repo`) and tries to git clone it (it
# failed the CLI's first real publish, v0.1.0); the tarball path must start with ./ to be a file.
test_npm_publish_names_a_local_file() {
  need "$PUB" || return 1
  local lines bad
  # Every npm publish command, wherever it sits on a line (after `- run:`, `if !`, `;`, `||`, an env
  # prefix); comment lines and the echo of the skipped step are not commands.
  lines="$(grep -nE '(^|[^[:alnum:]_-])npm[[:space:]]+publish([[:space:]]|$)' "$PUB" | grep -vE '^[0-9]+:[[:space:]]*#' | grep -vE 'echo "[^"]*npm publish')"
  [ -n "$lines" ] || { fail "npm-publish.yml has no npm publish command"; return 1; }
  # Each occurrence on its own: the word after npm publish must be "./<path>".
  bad="$(printf '%s\n' "$lines" | while IFS= read -r l; do
    printf '%s\n' "$l" | grep -oE 'npm[[:space:]]+publish([[:space:]]+[^[:space:]]*)?' | grep -vxE 'npm publish "\./[^"]*"' | sed "s|^|${l%%:*}: |"
  done)"
  [ -z "$bad" ] || fail "npm publish must name its tarball as \"./<path>\", or npm takes dir/file for a GitHub repo" "$bad"
}
# The publish job is allow-listed, not only deny-listed.
test_publish_job_is_allow_listed() {
  local bad
  [ "$(job publish | awk '$0 == "    permissions:" { on = 1; next } on && /^    [^ ]/ { on = 0 } on' | sed 's/[[:space:]]*$//')" = "$(printf '      contents: read\n      id-token: write')" ] \
    || fail "publish permissions must be exactly contents: read and id-token: write"
  bad="$(job publish | grep -E 'uses:' | grep -vE 'uses: (actions/download-artifact|actions/setup-node)@[0-9a-f]{40}$')"
  [ -z "$bad" ] || fail "the publish job may use only download-artifact and setup-node" "$bad"
  bad="$(job publish | grep -nE 'curl|wget|\| *(ba|z)?sh( |$)|(ba|z)?sh -c|eval |source |\. \./|node -e .*require\(.child_process')"
  [ -z "$bad" ] || fail "the publish job may not fetch or run scripts" "$bad"
  [ "$(job publish | grep -cE '^      - ')" = 6 ] || fail "the publish job has exactly 6 steps (download, digest, setup-node, npm version check, publish, off)" "$(job publish | grep -E '^      - ')"
}
# The publish job holds the OIDC token, so its exact text is pinned: any edit, even inside an
# existing run script, fails here until the job is reviewed and PUBLISH_JOB_SHA256 is updated.
PUBLISH_JOB_SHA256=e10e998e09e21c6652a55b82b22eb353a78c639957319c78a4b0dcc8453209c3
sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi | cut -c1-64; }
test_publish_job_text_is_pinned() {
  local got
  got="$(job publish | sha256)"
  [ "$got" = "$PUBLISH_JOB_SHA256" ] || fail "the publish job changed (sha256 $got); review it, then update PUBLISH_JOB_SHA256"
}
test_release_details_are_kept() {
  [ "$(block "$PUB" concurrency | strip)" = "$(printf 'concurrency:\n  group: npm-publish\n  cancel-in-progress: false')" ] \
    || fail "concurrency must be group npm-publish, cancel-in-progress: false"
  # shellcheck disable=SC2016 # matched literally
  job publish | grep -qxF '          [ "$PRERELEASE" = true ] && set -- "$@" --tag next' || fail "a release candidate must publish under --tag next"
  # shellcheck disable=SC2016 # matched literally
  job build | grep -qF '[ "$(git rev-parse HEAD)" = "$(git rev-parse "refs/tags/$TAG^{commit}")" ]' || fail "the build job must check HEAD is the tag's commit"
}
# shellcheck disable=SC2016 # the checks match workflow text literally
test_version_is_set_before_the_build() {
  local v c
  v="$(job build | grep -nF 'npm version "$VERSION" --no-git-tag-version' | cut -d: -f1)"
  c="$(job build | grep -nxF '          npm run check' | cut -d: -f1)"
  [ -n "$v" ] && [ -n "$c" ] && [ "$v" -lt "$c" ] || fail "npm version must run before npm run check (so the VERSION test checks the tag's version)"
  job build | grep -qF 'export const VERSION = \"$VERSION\";/" src/surface.ts' || fail "the build job must set src/surface.ts VERSION from the tag"
  job build | grep -qF 'for f in package/dist/surface.js package/dist/cjs/surface.js; do' || fail "the pack step must check both built VERSION constants"
  grep -qxF 'export const VERSION = "0.0.0";' "$ROOT/packages/test-ts/src/surface.ts" || fail "src/surface.ts keeps VERSION 0.0.0: the tag sets it"
}
test_publish_checks_the_tarball_digest() {
  job build | grep -qE 'echo "digest=\$\(sha256sum ' || fail "the build job must report the tarball's sha256 as an output"
  # shellcheck disable=SC2016 # matched literally
  job publish | grep -qF 'DIGEST: ${{ needs.build.outputs.digest }}' || fail "the publish job must take the digest from the build job's output, not the artifact"
  # shellcheck disable=SC2016 # matched literally
  job publish | grep -qxF "        run: printf '%s  %s\\n' \"\$DIGEST\" \"out/\$FILE\" | sha256sum -c -" || fail "the publish job must check the tarball against DIGEST exactly"
}
test_tag_is_validated_and_never_inlined() {
  local bad
  job build | grep -qxF "      TAG: \${{ github.event.release.tag_name }}" || fail "the tag must reach scripts through env TAG"
  # Any ${{ }} inside a run script (one line or a block) is an injection risk: values go through env.
  bad="$(awk '/^[ \t]*(- )?run:/ { i = match($0, /[^ -]/); r = 1; if ($0 ~ /\$\{\{/) print NR ": " $0; next }
    r { if ($0 ~ /^[ \t]*$/) next; j = match($0, /[^ ]/); if (j <= i) r = 0; else if ($0 ~ /\$\{\{/) print NR ": " $0 }' "$PUB")"
  [ -z "$bad" ] || fail "no \${{ }} expression inside a run script" "$bad"
  job build | grep -qF '=~ ^mcp-test-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-rc\.(0|[1-9][0-9]*))?$ ]]' \
    || fail "the build job must check the whole tag against mcp-test-v<semver>[-rc.N] with [[ =~ ]]"
}
test_build_checks_out_the_tag_on_main() {
  job build | grep -qxE '          persist-credentials: false' || fail "checkout must set persist-credentials: false"
  job build | grep -qF 'git merge-base --is-ancestor' || fail "the build job must check the tag is on main"
  job build | grep -qF 'npm run check' || fail "the build job must run the package's full check"
}
test_every_action_pinned() {
  local bad
  bad="$(grep -rnE '^[[:space:]]*[^#[:space:]].*u[s]es' "$WF" | grep -vE ':[[:space:]]*(-[[:space:]]+)?u[s]es:[[:space:]]+(\./[^[:space:]]*|[^@[:space:]"'\'']+@[0-9a-f]{40})([[:space:]]+#.*)?$')"
  [ -z "$bad" ] || fail "an action is not pinned to a commit SHA" "$bad"
}
test_package_ships_its_licence() {
  cmp -s "$ROOT/LICENSE" "$ROOT/packages/test-ts/LICENSE" || fail "packages/test-ts/LICENSE must be a copy of LICENSE (npm packs only the package folder)"
  grep -qF '"version": "0.0.0",' "$ROOT/packages/test-ts/package.json" || fail "package.json version stays 0.0.0: the tag sets the published version"
}

for t in $(declare -F | awk '{print $3}' | grep '^test_'); do
  FAILED=0
  "$t" || FAILED=1
  if [ "$FAILED" = 0 ]; then passed=$((passed + 1)); printf '  PASS  %s\n' "$t"; else failed=$((failed + 1)); fi
done
echo "passed=$passed failed=$failed"
[ "$failed" -eq 0 ]
