#!/usr/bin/env bash
# Decides whether Full CI has to run the test suites. Writes to --github-output:
#   tests=false       the change only touches documentation, or this exact code already passed in its PR
#   reuse_run=<id>    the PR run whose coverage SonarQube Cloud reads on main instead of testing again
# Anything it cannot prove runs every suite.

set -euo pipefail

REPO="" EVENT="" SHA="" PR="" OUTPUT="/dev/stdout"
while [ "$#" -gt 0 ]; do
    case "$1" in
        --repo) REPO="$2"; shift 2 ;;
        --event) EVENT="$2"; shift 2 ;;
        --sha) SHA="$2"; shift 2 ;;
        --pr) PR="$2"; shift 2 ;;
        --github-output) OUTPUT="$2"; shift 2 ;;
        *) printf 'Unknown option: %s\n' "$1" >&2; exit 2 ;;
    esac
done

decide() {
    printf '%s\n' "$3" >&2
    printf 'tests=%s\nreuse_run=%s\n' "$1" "$2" >> "${OUTPUT}"
    exit 0
}

# A renamed file counts with both names.
if [ "${EVENT}" = "pull_request" ]; then
    files="$(gh api --paginate "repos/${REPO}/pulls/${PR}/files?per_page=100" --jq '.[] | .filename, (.previous_filename // empty)')"
else
    files="$(gh api --paginate "repos/${REPO}/commits/${SHA}?per_page=100" --jq '.files[] | .filename, (.previous_filename // empty)')"
fi
if [ -n "${files}" ] && ! grep -qvE '^docs/|\.md$|^LICENSE$' <<< "${files}"; then
    decide false "" "Only documentation changed: the test suites are skipped."
fi

[ "${EVENT}" = "push" ] || decide true "" "Code changed: every suite runs."

# On main, the merge of an up-to-date branch has the same files that its PR tested.
read -r tree head <<< "$(gh api "repos/${REPO}/git/commits/${SHA}" --jq '[.tree.sha, (.parents[1].sha // "")] | join(" ")')"
[ -n "${head}" ] || decide true "" "Not a merge commit: every suite runs."
[ "$(gh api "repos/${REPO}/git/commits/${head}" --jq '.tree.sha')" = "${tree}" ] \
    || decide true "" "The merge differs from the branch that the PR tested: every suite runs."
run="$(gh api "repos/${REPO}/actions/workflows/pull-request-ci.yml/runs?event=pull_request&status=success&head_sha=${head}&per_page=1" \
    --jq '.workflow_runs[0].id // empty')"
[ -n "${run}" ] || decide true "" "No successful PR run for ${head}: every suite runs."
coverage="$(gh api "repos/${REPO}/actions/runs/${run}/artifacts?per_page=100" \
    --jq '[.artifacts[] | select(.expired | not) | .name | select(. == "backend-sonar-inputs" or . == "frontend-sonar-inputs")] | unique | length')"
[ "${coverage}" = "2" ] || decide true "" "The coverage of PR run ${run} is gone: every suite runs."
decide false "${run}" "This code already passed in PR run ${run}: its results are reused."
