#!/usr/bin/env bash
# Automated verification for Infracture's shared distribution scripts and workflows (#121).
# Runs against real temporary Git repositories and real Docker Compose CLI validation.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPTS_DIR="${ROOT_DIR}/scripts/ci"

TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "${TMP_ROOT}"' EXIT

PASS_COUNT=0
FAIL_COUNT=0

pass() {
    PASS_COUNT=$((PASS_COUNT + 1))
    printf 'PASS: %s\n' "$1"
}

fail() {
    FAIL_COUNT=$((FAIL_COUNT + 1))
    printf 'FAIL: %s\n' "$1" >&2
}

assert_eq() {
    local actual="$1"
    local expected="$2"
    local label="$3"
    if [ "${actual}" = "${expected}" ]; then
        pass "${label}"
    else
        fail "${label} (expected '${expected}', got '${actual}')"
    fi
}

assert_contains() {
    local haystack="$1"
    local needle="$2"
    local label="$3"
    if printf '%s' "${haystack}" | grep -Fq -- "${needle}"; then
        pass "${label}"
    else
        fail "${label} (missing '${needle}')"
    fi
}

assert_fails() {
    local label="$1"
    shift
    if "$@" >/dev/null 2>&1; then
        fail "${label} (expected non-zero exit, got 0)"
    else
        pass "${label}"
    fi
}

get_kv() {
    local text="$1"
    local key="$2"
    printf '%s\n' "${text}" | awk -F= -v k="${key}" '$1 == k { sub(/^[^=]*=/, ""); print; exit }'
}

# Build a real bare origin + full clone with multiple branches, older commits,
# an incompatible pre-#119 commit, a tag colliding with a short SHA, and untrusted branch names.
setup_git_fixture() {
    local origin="${TMP_ROOT}/origin.git"
    local work="${TMP_ROOT}/work"
    local clone="${TMP_ROOT}/clone"

    git init --bare -b main -q "${origin}"
    git init -q "${work}"
    git -C "${work}" config user.email "test@example.com"
    git -C "${work}" config user.name "Test User"
    git -C "${work}" checkout -q -b main

    mkdir -p "${work}/backend" "${work}/frontend" "${work}/docker" "${work}/demo-app" "${work}/load-balancer" "${work}/load-generator"
    cat > "${work}/backend/pom.xml" <<'EOF'
<project>
    <groupId>es.codeurjc</groupId>
    <artifactId>infracture-backend</artifactId>
    <version>0.1.0</version>
</project>
EOF
    cat > "${work}/frontend/package.json" <<'EOF'
{
  "name": "frontend",
  "version": "0.1.0",
  "private": true
}
EOF
    printf 'FROM scratch\n' > "${work}/docker/Dockerfile"
    printf 'FROM scratch\n' > "${work}/demo-app/Dockerfile"
    printf 'FROM scratch\n' > "${work}/load-balancer/Dockerfile"
    printf 'FROM scratch\n' > "${work}/load-generator/Dockerfile"

    # Commit 1: pre-#119 commit (missing docker/docker-compose.yml).
    git -C "${work}" add .
    git -C "${work}" commit -q -m "pre-compose commit"
    SHA_NO_COMPOSE="$(git -C "${work}" rev-parse HEAD)"

    # Commit 2: older valid main commit with normalized :0.1 refs so tests stay independent
    # of post-release version bumps on docker/docker-compose.yml (#131).
    python3 -c '
import pathlib, re, sys
text = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
for repo in ("infracture", "infracture-demo-app", "infracture-load-balancer", "infracture-load-generator"):
    text = re.sub(rf"(pruizz/{repo}:)[^\s}}@]+", r"\g<1>0.1", text)
pathlib.Path(sys.argv[2]).write_text(text, encoding="utf-8")
' "${ROOT_DIR}/docker/docker-compose.yml" "${work}/docker/docker-compose.yml"
    git -C "${work}" add docker/docker-compose.yml
    git -C "${work}" commit -q -m "add compose"
    SHA_MAIN_OLDER="$(git -C "${work}" rev-parse HEAD)"

    # Commit 3: latest main commit (includes docker-compose-dev.yml).
    cp "${ROOT_DIR}/docker/docker-compose-dev.yml" "${work}/docker/docker-compose-dev.yml"
    printf '# latest\n' >> "${work}/docker/Dockerfile"
    git -C "${work}" add docker/Dockerfile docker/docker-compose-dev.yml
    git -C "${work}" commit -q -m "main latest"
    SHA_MAIN_LATEST="$(git -C "${work}" rev-parse HEAD)"

    # Feature branch with mixed case, slash, dot, underscore and two commits.
    git -C "${work}" checkout -q -b "feature/My_Branch.1" "${SHA_MAIN_OLDER}"
    printf '# feat 1\n' >> "${work}/demo-app/Dockerfile"
    git -C "${work}" add demo-app/Dockerfile
    git -C "${work}" commit -q -m "feature older"
    SHA_FEAT_OLDER="$(git -C "${work}" rev-parse HEAD)"

    printf '# feat 2\n' >> "${work}/demo-app/Dockerfile"
    git -C "${work}" add demo-app/Dockerfile
    git -C "${work}" commit -q -m "feature latest"
    SHA_FEAT_LATEST="$(git -C "${work}" rev-parse HEAD)"

    # Untrusted branch names and leading-underscore branch.
    git -C "${work}" checkout -q -b 'feat/${HOME},"x";$(id)' "${SHA_MAIN_LATEST}"
    git -C "${work}" checkout -q -b 'feat/${a-b' "${SHA_MAIN_LATEST}"
    git -C "${work}" checkout -q -b '_wip' "${SHA_MAIN_LATEST}"

    # Branches literally named dev and latest.
    git -C "${work}" checkout -q -b "dev" "${SHA_MAIN_LATEST}"
    git -C "${work}" checkout -q -b "latest" "${SHA_MAIN_LATEST}"

    # Very long branch name (> 60 chars) to test truncation within OCI 128-char tag limit.
    LONG_BRANCH="feature/this-is-an-intentionally-very-long-branch-name-exceeding-sixty-characters"
    git -C "${work}" checkout -q -b "${LONG_BRANCH}" "${SHA_MAIN_LATEST}"

    # Create a tag named after a 7-char hex prefix that points to SHA_MAIN_LATEST,
    # NOT to a commit whose SHA starts with that prefix (M5 tag-collision test).
    TAG_HEX="abcdef1"
    if [ "${SHA_MAIN_LATEST#abcdef1}" != "${SHA_MAIN_LATEST}" ]; then
        TAG_HEX="fedcba9"
    fi
    git -C "${work}" tag "${TAG_HEX}" "${SHA_MAIN_LATEST}"

    git -C "${work}" remote add origin "${origin}"
    git -C "${work}" push -q --all origin
    git -C "${work}" push -q --tags origin

    git clone -q "${origin}" "${clone}"
    CLONE_DIR="${clone}"
    ORIGIN_DIR="${origin}"
}

test_resolve_manual_target() {
    local script="${SCRIPTS_DIR}/resolve-manual-target.sh"
    if [ ! -x "${script}" ]; then
        fail "resolve-manual-target.sh exists and is executable"
        return
    fi

    local fixed_now="2026-12-16T19:30:00Z"
    local out

    # 1. main latest (empty branch falls back to default branch)
    out="$("${script}" --repo "${CLONE_DIR}" --branch "" --default-branch "main" --commit "" --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" source_branch)" "main" "resolve main/latest keeps source_branch"
    assert_eq "$(get_kv "${out}" commit_sha)" "${SHA_MAIN_LATEST}" "resolve main/latest resolves HEAD SHA"
    assert_eq "$(get_kv "${out}" manual_tag)" "main-20261216-193000Z-${SHA_MAIN_LATEST:0:7}" "resolve main/latest formats tag"
    assert_eq "$(get_kv "${out}" app_version)" "0.1.0" "resolve main/latest extracts pom version"

    # 2. main older full SHA
    out="$("${script}" --repo "${CLONE_DIR}" --branch "main" --default-branch "main" --commit "${SHA_MAIN_OLDER}" --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" commit_sha)" "${SHA_MAIN_OLDER}" "resolve main/older full SHA keeps exact older SHA"
    assert_eq "$(get_kv "${out}" manual_tag)" "main-20261216-193000Z-${SHA_MAIN_OLDER:0:7}" "resolve main/older full SHA formats tag"

    # 3. main older 7-char short SHA
    out="$("${script}" --repo "${CLONE_DIR}" --branch "main" --default-branch "main" --commit "${SHA_MAIN_OLDER:0:7}" --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" commit_sha)" "${SHA_MAIN_OLDER}" "resolve main/older short SHA resolves exact older SHA"

    # 4. feature branch latest + normalization
    out="$("${script}" --repo "${CLONE_DIR}" --branch "feature/My_Branch.1" --default-branch "main" --commit "" --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" source_branch)" "feature/My_Branch.1" "resolve feature/latest preserves original branch"
    assert_eq "$(get_kv "${out}" commit_sha)" "${SHA_FEAT_LATEST}" "resolve feature/latest resolves feature HEAD"
    assert_eq "$(get_kv "${out}" manual_tag)" "feature-my_branch.1-20261216-193000Z-${SHA_FEAT_LATEST:0:7}" "resolve feature/latest normalizes slug"

    # 5. feature branch older SHA
    out="$("${script}" --repo "${CLONE_DIR}" --branch "feature/My_Branch.1" --default-branch "main" --commit "${SHA_FEAT_OLDER:0:7}" --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" commit_sha)" "${SHA_FEAT_OLDER}" "resolve feature/older SHA keeps exact older SHA"

    # 6. Branch named dev / latest never yields plain dev or latest tag
    out="$("${script}" --repo "${CLONE_DIR}" --branch "dev" --default-branch "main" --commit "" --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" manual_tag)" "dev-20261216-193000Z-${SHA_MAIN_LATEST:0:7}" "branch named dev produces timestamped manual tag"
    out="$("${script}" --repo "${CLONE_DIR}" --branch "latest" --default-branch "main" --commit "" --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" manual_tag)" "latest-20261216-193000Z-${SHA_MAIN_LATEST:0:7}" "branch named latest produces timestamped manual tag"

    # 7. Long branch truncated safely within 128 chars
    out="$("${script}" --repo "${CLONE_DIR}" --branch "${LONG_BRANCH}" --default-branch "main" --commit "" --now "${fixed_now}")"
    local long_tag
    long_tag="$(get_kv "${out}" manual_tag)"
    if [ "${#long_tag}" -le 128 ] && [ "${#long_tag}" -le 66 ]; then
        pass "long branch tag truncated safely (${#long_tag} chars)"
    else
        fail "long branch tag too long (${#long_tag} chars): ${long_tag}"
    fi

    # 8. Untrusted branch name and leading underscore sanitized for tag, original preserved
    out="$("${script}" --repo "${CLONE_DIR}" --branch 'feat/${HOME},"x";$(id)' --default-branch "main" --commit "" --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" source_branch)" 'feat/${HOME},"x";$(id)' "untrusted branch preserved in source_branch"
    assert_eq "$(get_kv "${out}" manual_tag)" "feat-home-x-id-20261216-193000Z-${SHA_MAIN_LATEST:0:7}" "untrusted branch sanitized cleanly in tag"

    out="$("${script}" --repo "${CLONE_DIR}" --branch '_wip' --default-branch "main" --commit "" --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" source_branch)" "_wip" "leading-underscore branch preserved in source_branch"
    assert_eq "$(get_kv "${out}" manual_tag)" "wip-20261216-193000Z-${SHA_MAIN_LATEST:0:7}" "leading-underscore branch produces valid OCI tag"

    # 9. Negative cases (all must fail before build/publish)
    assert_fails "reject nonexistent branch" \
        "${script}" --repo "${CLONE_DIR}" --branch "does-not-exist" --default-branch "main" --commit "" --now "${fixed_now}"
    assert_fails "reject nonexistent SHA" \
        "${script}" --repo "${CLONE_DIR}" --branch "main" --default-branch "main" --commit "0000000deadbeef" --now "${fixed_now}"
    assert_fails "reject commit from another branch" \
        "${script}" --repo "${CLONE_DIR}" --branch "main" --default-branch "main" --commit "${SHA_FEAT_LATEST}" --now "${fixed_now}"
    assert_fails "reject commit HEAD keyword" \
        "${script}" --repo "${CLONE_DIR}" --branch "main" --default-branch "main" --commit "HEAD" --now "${fixed_now}"
    assert_fails "reject commit ref expression main~1" \
        "${script}" --repo "${CLONE_DIR}" --branch "main" --default-branch "main" --commit "main~1" --now "${fixed_now}"
    assert_fails "reject tag colliding with short hex SHA (M5)" \
        "${script}" --repo "${CLONE_DIR}" --branch "main" --default-branch "main" --commit "${TAG_HEX}" --now "${fixed_now}"
    assert_fails "reject incompatible commit missing docker/docker-compose.yml (M1)" \
        "${script}" --repo "${CLONE_DIR}" --branch "main" --default-branch "main" --commit "${SHA_NO_COMPOSE}" --now "${fixed_now}"
    assert_fails "reject shallow clone when resolving older commit (B2)" \
        bash -c '
            shallow="'"${TMP_ROOT}"'/shallow"
            git clone -q --depth 1 "file://'"${TMP_ROOT}"'/origin.git" "${shallow}"
            "'"${script}"'" --repo "${shallow}" --branch "main" --default-branch "main" --commit "'"${SHA_MAIN_OLDER}"'" --now "'"${fixed_now}"'"
        '
}

test_validate_publish_inputs() {
    local script="${SCRIPTS_DIR}/validate-publish-inputs.sh"
    if [ ! -x "${script}" ]; then
        fail "validate-publish-inputs.sh exists and is executable"
        return
    fi

    local valid_tag="main-20261216-193000Z-${SHA_MAIN_LATEST:0:7}"
    local out
    out="$("${script}" \
        --channel "manual" \
        --source-branch 'feat/${HOME},"x";$(id)' \
        --commit-sha "${SHA_MAIN_LATEST}" \
        --tags "${valid_tag}")"
    assert_eq "$(get_kv "${out}" primary_tag)" "${valid_tag}" "validate returns primary_tag"
    assert_eq "$(get_kv "${out}" compose_source)" "docker/docker-compose.yml" "validate selects stable compose for manual channel"
    assert_eq "$(get_kv "${out}" branch_label)" '"es.codeurjc.infracture.branch=feat/${HOME},""x"";$(id)"' "validate CSV-quotes untrusted branch label (M3)"

    # dev channel valid case
    out="$("${script}" \
        --channel "dev" \
        --source-branch "main" \
        --commit-sha "${SHA_MAIN_LATEST}" \
        --tags "dev")"
    assert_eq "$(get_kv "${out}" primary_tag)" "dev" "validate dev returns primary_tag=dev"
    assert_eq "$(get_kv "${out}" compose_source)" "docker/docker-compose-dev.yml" "validate dev selects docker-compose-dev.yml"
    assert_eq "$(get_kv "${out}" app_refs)" "docker.io/pruizz/infracture:dev" "validate dev formats app_refs"
    assert_eq "$(get_kv "${out}" demo_app_refs)" "docker.io/pruizz/infracture-demo-app:dev" "validate dev formats demo_app_refs"
    assert_eq "$(get_kv "${out}" load_balancer_refs)" "docker.io/pruizz/infracture-load-balancer:dev" "validate dev formats load_balancer_refs"
    assert_eq "$(get_kv "${out}" load_generator_refs)" "docker.io/pruizz/infracture-load-generator:dev" "validate dev formats load_generator_refs"
    assert_eq "$(get_kv "${out}" branch_label)" '"es.codeurjc.infracture.branch=main"' "validate dev sets branch_label=main"

    # release channel valid case (distinct image tags vs Compose OCI tags, #123 / #60 ID41)
    out="$("${script}" \
        --channel "release" \
        --source-branch "refs/tags/0.1" \
        --commit-sha "${SHA_MAIN_LATEST}" \
        --app-version "0.1.0" \
        --tags "0.1.0,0.1,latest" \
        --compose-tags "0.1,latest")"
    assert_eq "$(get_kv "${out}" primary_tag)" "0.1" "validate release sets primary_tag=0.1"
    assert_eq "$(get_kv "${out}" compose_tags)" "0.1,latest" "validate release returns compose_tags=0.1,latest"
    assert_eq "$(get_kv "${out}" compose_source)" "docker/docker-compose.yml" "validate release selects stable docker-compose.yml"
    assert_eq "$(get_kv "${out}" app_refs)" "docker.io/pruizz/infracture:0.1.0,docker.io/pruizz/infracture:0.1,docker.io/pruizz/infracture:latest" "validate release formats 3 app_refs"
    assert_eq "$(get_kv "${out}" demo_app_refs)" "docker.io/pruizz/infracture-demo-app:0.1.0,docker.io/pruizz/infracture-demo-app:0.1,docker.io/pruizz/infracture-demo-app:latest" "validate release formats 3 demo_app_refs"
    assert_eq "$(get_kv "${out}" load_balancer_refs)" "docker.io/pruizz/infracture-load-balancer:0.1.0,docker.io/pruizz/infracture-load-balancer:0.1,docker.io/pruizz/infracture-load-balancer:latest" "validate release formats 3 load_balancer_refs"
    assert_eq "$(get_kv "${out}" load_generator_refs)" "docker.io/pruizz/infracture-load-generator:0.1.0,docker.io/pruizz/infracture-load-generator:0.1,docker.io/pruizz/infracture-load-generator:latest" "validate release formats 3 load_generator_refs"
    assert_eq "$(get_kv "${out}" branch_label)" '"es.codeurjc.infracture.branch=refs/tags/0.1"' "validate release sets branch_label=refs/tags/0.1"

    # Verify --github-output writes compose_source and compose_tags for manual, dev and release channels
    local val_gh_out="${TMP_ROOT}/validate-github-output.txt"
    : > "${val_gh_out}"
    "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "${valid_tag}" --github-output "${val_gh_out}"
    assert_eq "$(get_kv "$(cat "${val_gh_out}")" compose_source)" "docker/docker-compose.yml" "validate --github-output writes compose_source for manual"
    assert_eq "$(get_kv "$(cat "${val_gh_out}")" compose_tags)" "${valid_tag}" "validate --github-output defaults compose_tags to tags for manual"
    : > "${val_gh_out}"
    "${script}" --channel "dev" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "dev" --github-output "${val_gh_out}"
    assert_eq "$(get_kv "$(cat "${val_gh_out}")" compose_source)" "docker/docker-compose-dev.yml" "validate --github-output writes compose_source for dev"
    assert_eq "$(get_kv "$(cat "${val_gh_out}")" compose_tags)" "dev" "validate --github-output writes compose_tags=dev for dev"
    : > "${val_gh_out}"
    "${script}" --channel "release" --source-branch "refs/tags/0.1" --commit-sha "${SHA_MAIN_LATEST}" --app-version "0.1.0" --tags "0.1.0,0.1,latest" --compose-tags "0.1,latest" --github-output "${val_gh_out}"
    assert_eq "$(get_kv "$(cat "${val_gh_out}")" primary_tag)" "0.1" "validate --github-output writes primary_tag=0.1 for release"
    assert_eq "$(get_kv "$(cat "${val_gh_out}")" compose_tags)" "0.1,latest" "validate --github-output writes compose_tags=0.1,latest for release"
    assert_eq "$(get_kv "$(cat "${val_gh_out}")" compose_source)" "docker/docker-compose.yml" "validate --github-output writes compose_source for release"

    assert_fails "reject dev tag in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "dev"
    assert_fails "reject latest tag in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "latest"
    assert_fails "reject 0.1 tag in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "0.1"
    assert_fails "reject multiple tags in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "${valid_tag},latest"
    assert_fails "reject mismatched compose_tags in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "${valid_tag}" --compose-tags "latest"
    assert_fails "reject latest tag in dev channel" \
        "${script}" --channel "dev" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "latest"
    assert_fails "reject dev,latest multi-tag in dev channel" \
        "${script}" --channel "dev" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "dev,latest"
    assert_fails "reject mismatched compose_tags in dev channel" \
        "${script}" --channel "dev" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "dev" --compose-tags "dev,latest"
    assert_fails "reject 0.1 tag in dev channel" \
        "${script}" --channel "dev" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "0.1"
    assert_fails "reject manual tag in dev channel" \
        "${script}" --channel "dev" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "${valid_tag}"
    assert_fails "reject non-main branch in dev channel" \
        "${script}" --channel "dev" --source-branch "feature/other" --commit-sha "${SHA_MAIN_LATEST}" --tags "dev"
    assert_fails "reject release with non-refs/tags source_branch" \
        "${script}" --channel "release" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --app-version "0.1.0" --tags "0.1.0,0.1,latest" --compose-tags "0.1,latest"
    assert_fails "reject release with v-prefixed tag ref" \
        "${script}" --channel "release" --source-branch "refs/tags/v0.1" --commit-sha "${SHA_MAIN_LATEST}" --app-version "0.1.0" --tags "0.1.0,0.1,latest" --compose-tags "0.1,latest"
    assert_fails "reject release with mismatched app_version" \
        "${script}" --channel "release" --source-branch "refs/tags/0.1" --commit-sha "${SHA_MAIN_LATEST}" --app-version "0.2.0-SNAPSHOT" --tags "0.1.0,0.1,latest" --compose-tags "0.1,latest"
    assert_fails "reject release with missing app_version" \
        "${script}" --channel "release" --source-branch "refs/tags/0.1" --commit-sha "${SHA_MAIN_LATEST}" --tags "0.1.0,0.1,latest" --compose-tags "0.1,latest"
    assert_fails "reject release publishing 0.1.0 in compose_tags" \
        "${script}" --channel "release" --source-branch "refs/tags/0.1" --commit-sha "${SHA_MAIN_LATEST}" --app-version "0.1.0" --tags "0.1.0,0.1,latest" --compose-tags "0.1.0,0.1,latest"
    assert_fails "reject release omitting latest" \
        "${script}" --channel "release" --source-branch "refs/tags/0.1" --commit-sha "${SHA_MAIN_LATEST}" --app-version "0.1.0" --tags "0.1.0,0.1" --compose-tags "0.1"
    assert_fails "reject release with dev tag" \
        "${script}" --channel "release" --source-branch "refs/tags/0.1" --commit-sha "${SHA_MAIN_LATEST}" --app-version "0.1.0" --tags "0.1.0,0.1,dev" --compose-tags "0.1,latest"
    assert_fails "reject unknown channel" \
        "${script}" --channel "staging" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "${valid_tag}"
    assert_fails "reject short commit SHA" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST:0:7}" --tags "${valid_tag}"
    assert_fails "reject manual tag whose trailing short SHA disagrees with commit_sha" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "main-20261216-193000Z-0000000"
}

test_resolve_dev_target() {
    local script="${SCRIPTS_DIR}/resolve-dev-target.sh"
    if [ ! -x "${script}" ]; then
        fail "resolve-dev-target.sh exists and is executable"
        return
    fi

    local fixed_now="2026-12-18T19:30:00Z"
    local out

    # 1. Exact tip of origin/main -> should_publish=true
    out="$("${script}" \
        --repo "${CLONE_DIR}" \
        --event-name "push" \
        --source-branch "main" \
        --conclusion "success" \
        --commit-sha "${SHA_MAIN_LATEST}" \
        --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" should_publish)" "true" "resolve-dev publishes when commit is origin/main tip"
    assert_eq "$(get_kv "${out}" source_branch)" "main" "resolve-dev emits source_branch=main"
    assert_eq "$(get_kv "${out}" commit_sha)" "${SHA_MAIN_LATEST}" "resolve-dev emits exact integrated SHA"
    assert_eq "$(get_kv "${out}" app_version)" "0.1.0" "resolve-dev extracts app_version"
    assert_eq "$(get_kv "${out}" build_date)" "${fixed_now}" "resolve-dev emits UTC build_date"
    assert_eq "$(get_kv "${out}" current_main_sha)" "${SHA_MAIN_LATEST}" "resolve-dev emits current_main_sha"

    # 1b. --github-output path writes publish outputs cleanly
    local dev_gh_out="${TMP_ROOT}/resolve-dev-output.txt"
    : > "${dev_gh_out}"
    "${script}" \
        --repo "${CLONE_DIR}" \
        --event-name "push" \
        --source-branch "main" \
        --conclusion "success" \
        --commit-sha "${SHA_MAIN_LATEST}" \
        --now "${fixed_now}" \
        --github-output "${dev_gh_out}"
    local dev_gh_text
    dev_gh_text="$(cat "${dev_gh_out}")"
    assert_eq "$(get_kv "${dev_gh_text}" should_publish)" "true" "resolve-dev --github-output writes should_publish=true"
    assert_eq "$(get_kv "${dev_gh_text}" commit_sha)" "${SHA_MAIN_LATEST}" "resolve-dev --github-output writes commit_sha"
    assert_eq "$(get_kv "${dev_gh_text}" app_version)" "0.1.0" "resolve-dev --github-output writes app_version"
    assert_eq "$(get_kv "${dev_gh_text}" build_date)" "${fixed_now}" "resolve-dev --github-output writes build_date"

    # 2. Strict ancestor of origin/main (delayed run or manual re-run of old run) -> skip cleanly
    : > "${dev_gh_out}"
    "${script}" \
        --repo "${CLONE_DIR}" \
        --event-name "push" \
        --source-branch "main" \
        --conclusion "success" \
        --commit-sha "${SHA_MAIN_OLDER}" \
        --now "${fixed_now}" \
        --github-output "${dev_gh_out}"
    out="$(cat "${dev_gh_out}")"
    assert_eq "$(get_kv "${out}" should_publish)" "false" "resolve-dev --github-output skips superseded ancestor cleanly"
    assert_eq "$(get_kv "${out}" skip_reason)" "superseded_by_newer_main" "resolve-dev --github-output reports superseded_by_newer_main"
    assert_eq "$(get_kv "${out}" current_main_sha)" "${SHA_MAIN_LATEST}" "resolve-dev --github-output reports current live main SHA"
    assert_eq "$(get_kv "${out}" commit_sha)" "${SHA_MAIN_OLDER}" "resolve-dev --github-output preserves requested SHA"

    # 3. Negative cases (fail closed)
    assert_fails "resolve-dev rejects commit from another branch" \
        "${script}" --repo "${CLONE_DIR}" --event-name "push" --source-branch "main" --conclusion "success" --commit-sha "${SHA_FEAT_LATEST}" --now "${fixed_now}"
    assert_fails "resolve-dev rejects short SHA" \
        "${script}" --repo "${CLONE_DIR}" --event-name "push" --source-branch "main" --conclusion "success" --commit-sha "${SHA_MAIN_LATEST:0:7}" --now "${fixed_now}"
    assert_fails "resolve-dev rejects non-main branch" \
        "${script}" --repo "${CLONE_DIR}" --event-name "push" --source-branch "feature/My_Branch.1" --conclusion "success" --commit-sha "${SHA_MAIN_LATEST}" --now "${fixed_now}"
    assert_fails "resolve-dev rejects pull_request event" \
        "${script}" --repo "${CLONE_DIR}" --event-name "pull_request" --source-branch "main" --conclusion "success" --commit-sha "${SHA_MAIN_LATEST}" --now "${fixed_now}"
    assert_fails "resolve-dev rejects failed upstream CI conclusion" \
        "${script}" --repo "${CLONE_DIR}" --event-name "push" --source-branch "main" --conclusion "failure" --commit-sha "${SHA_MAIN_LATEST}" --now "${fixed_now}"
    assert_fails "resolve-dev rejects cancelled upstream CI conclusion" \
        "${script}" --repo "${CLONE_DIR}" --event-name "push" --source-branch "main" --conclusion "cancelled" --commit-sha "${SHA_MAIN_LATEST}" --now "${fixed_now}"

    # 4. Rejects tip missing docker/docker-compose-dev.yml
    local no_dev_origin="${TMP_ROOT}/no-dev-origin.git"
    local no_dev_work="${TMP_ROOT}/no-dev-work"
    local no_dev_clone="${TMP_ROOT}/no-dev-clone"
    git init --bare -b main -q "${no_dev_origin}"
    git clone -q "${ORIGIN_DIR}" "${no_dev_work}"
    git -C "${no_dev_work}" checkout -q -B main "${SHA_MAIN_OLDER}"
    git -C "${no_dev_work}" remote set-url origin "${no_dev_origin}"
    git -C "${no_dev_work}" push -q origin main
    git clone -q "${no_dev_origin}" "${no_dev_clone}"
    assert_fails "resolve-dev rejects main tip missing docker/docker-compose-dev.yml" \
        "${script}" --repo "${no_dev_clone}" --event-name "push" --source-branch "main" --conclusion "success" --commit-sha "${SHA_MAIN_OLDER}" --now "${fixed_now}"
}

test_assert_branch_tip() {
    local script="${SCRIPTS_DIR}/assert-branch-tip.sh"
    if [ ! -x "${script}" ]; then
        fail "assert-branch-tip.sh exists and is executable"
        return
    fi

    # 1. Passes when commit matches live remote branch tip
    if "${script}" --repo-url "file://${ORIGIN_DIR}" --branch "main" --commit-sha "${SHA_MAIN_LATEST}" >/dev/null 2>&1; then
        pass "assert-branch-tip passes when commit matches live origin/main tip"
    else
        fail "assert-branch-tip should pass for live origin/main tip"
    fi

    # 2. Fails for ancestor, foreign branch commit, missing branch, and invalid SHA
    assert_fails "assert-branch-tip rejects ancestor commit (anti-regression)" \
        "${script}" --repo-url "file://${ORIGIN_DIR}" --branch "main" --commit-sha "${SHA_MAIN_OLDER}"
    assert_fails "assert-branch-tip rejects commit on another branch" \
        "${script}" --repo-url "file://${ORIGIN_DIR}" --branch "main" --commit-sha "${SHA_FEAT_LATEST}"
    assert_fails "assert-branch-tip rejects nonexistent branch" \
        "${script}" --repo-url "file://${ORIGIN_DIR}" --branch "does-not-exist" --commit-sha "${SHA_MAIN_LATEST}"
    assert_fails "assert-branch-tip rejects short SHA" \
        "${script}" --repo-url "file://${ORIGIN_DIR}" --branch "main" --commit-sha "${SHA_MAIN_LATEST:0:7}"

    # 3. Simulate B1 ("Re-run failed jobs" after main advances from A to B)
    local moving_origin="${TMP_ROOT}/moving-origin.git"
    local moving_work="${TMP_ROOT}/moving-work"
    git init --bare -b main -q "${moving_origin}"
    git clone -q "${ORIGIN_DIR}" "${moving_work}"
    git -C "${moving_work}" config user.email "test@example.com"
    git -C "${moving_work}" config user.name "Test User"
    git -C "${moving_work}" checkout -q -B main "${SHA_MAIN_LATEST}"
    git -C "${moving_work}" remote set-url origin "${moving_origin}"
    git -C "${moving_work}" push -q origin main

    if "${script}" --repo-url "file://${moving_origin}" --branch "main" --commit-sha "${SHA_MAIN_LATEST}" >/dev/null 2>&1; then
        pass "assert-branch-tip passes before main advances"
    else
        fail "assert-branch-tip should pass before main advances"
    fi

    printf '# next merge\n' >> "${moving_work}/docker/Dockerfile"
    git -C "${moving_work}" add docker/Dockerfile
    git -C "${moving_work}" commit -q -m "advance main to B"
    local sha_b
    sha_b="$(git -C "${moving_work}" rev-parse HEAD)"
    git -C "${moving_work}" push -q origin main

    assert_fails "assert-branch-tip fails closed for A after main advances to B" \
        "${script}" --repo-url "file://${moving_origin}" --branch "main" --commit-sha "${SHA_MAIN_LATEST}"
    if "${script}" --repo-url "file://${moving_origin}" --branch "main" --commit-sha "${sha_b}" >/dev/null 2>&1; then
        pass "assert-branch-tip passes for new tip B"
    else
        fail "assert-branch-tip should pass for new tip B"
    fi
}

test_resolve_release_target() {
    local script="${SCRIPTS_DIR}/resolve-release-target.sh"
    if [ ! -x "${script}" ]; then
        fail "resolve-release-target.sh exists and is executable"
        return
    fi

    local fixed_now="2026-12-18T21:00:00Z"

    # Build an isolated release fixture with:
    # - Commit A on main: valid 0.1.0 / Compose :0.1 (tagged 0.1 lightweight and 0.1 annotated in separate repos)
    # - Commit B on main (after A): post-release 0.2.0-SNAPSHOT / frontend 0.2.0 / Compose :0.2 (#60 ID41)
    # - Unmerged feature branch with valid 0.1.0 / Compose :0.1 (tagged 0.1 in a separate repo -> must fail)
    # - Bad version commits on main for negative validation checks
    local rel_origin="${TMP_ROOT}/release-origin.git"
    local rel_work="${TMP_ROOT}/release-work"
    local rel_clone="${TMP_ROOT}/release-clone"

    git init --bare -b main -q "${rel_origin}"
    git clone -q "${ORIGIN_DIR}" "${rel_work}"
    git -C "${rel_work}" config user.email "test@example.com"
    git -C "${rel_work}" config user.name "Test User"
    git -C "${rel_work}" checkout -q -B main "${SHA_MAIN_LATEST}"
    git -C "${rel_work}" remote set-url origin "${rel_origin}"

    local sha_rel_01="${SHA_MAIN_LATEST}"
    git -C "${rel_work}" tag -a "0.1" -m "Infracture 0.1.0" "${sha_rel_01}"

    # Advance main to post-release ID41 state (0.2.0-SNAPSHOT / 0.2.0 / :0.2)
    sed -i.bak 's/<version>0\.1\.0<\/version>/<version>0.2.0-SNAPSHOT<\/version>/' "${rel_work}/backend/pom.xml" && rm -f "${rel_work}/backend/pom.xml.bak"
    sed -i.bak 's/"version": "0\.1\.0"/"version": "0.2.0"/' "${rel_work}/frontend/package.json" && rm -f "${rel_work}/frontend/package.json.bak"
    python3 -c '
import pathlib, re, sys
p = pathlib.Path(sys.argv[1])
text = p.read_text(encoding="utf-8")
for repo in ("infracture", "infracture-demo-app", "infracture-load-balancer", "infracture-load-generator"):
    text = re.sub(rf"(pruizz/{repo}:)0\.1\b", r"\g<1>0.2", text)
p.write_text(text, encoding="utf-8")
' "${rel_work}/docker/docker-compose.yml"
    git -C "${rel_work}" add backend/pom.xml frontend/package.json docker/docker-compose.yml
    git -C "${rel_work}" commit -q -m "chore: bump main to 0.2.0-SNAPSHOT"
    local sha_post_release
    sha_post_release="$(git -C "${rel_work}" rev-parse HEAD)"

    # Branch with valid 0.9.0/:0.9 commit NOT merged into main so ancestry is the ONLY failure reason (F4-M2)
    git -C "${rel_work}" checkout -q -b "feature/unmerged-release" "${sha_rel_01}"
    sed -i.bak 's/<version>0\.1\.0<\/version>/<version>0.9.0<\/version>/' "${rel_work}/backend/pom.xml" && rm -f "${rel_work}/backend/pom.xml.bak"
    sed -i.bak 's/"version": "0\.1\.0"/"version": "0.9.0"/' "${rel_work}/frontend/package.json" && rm -f "${rel_work}/frontend/package.json.bak"
    python3 -c '
import pathlib, re, sys
p = pathlib.Path(sys.argv[1])
text = p.read_text(encoding="utf-8")
for repo in ("infracture", "infracture-demo-app", "infracture-load-balancer", "infracture-load-generator"):
    text = re.sub(rf"(pruizz/{repo}:)0\.1\b", r"\g<1>0.9", text)
p.write_text(text, encoding="utf-8")
' "${rel_work}/docker/docker-compose.yml"
    git -C "${rel_work}" add backend/pom.xml frontend/package.json docker/docker-compose.yml
    git -C "${rel_work}" commit -q -m "unmerged 0.9.0 commit"
    local sha_unmerged
    sha_unmerged="$(git -C "${rel_work}" rev-parse HEAD)"
    git -C "${rel_work}" tag "0.9" "${sha_unmerged}"

    # Branch with mismatched package.json version (0.1.1 vs pom 0.1.0)
    git -C "${rel_work}" checkout -q -b "bad/pkg-mismatch" "${sha_rel_01}"
    sed -i.bak 's/"version": "0\.1\.0"/"version": "0.1.1"/' "${rel_work}/frontend/package.json" && rm -f "${rel_work}/frontend/package.json.bak"
    git -C "${rel_work}" add frontend/package.json
    git -C "${rel_work}" commit -q -m "bad package.json version"
    local sha_bad_pkg
    sha_bad_pkg="$(git -C "${rel_work}" rev-parse HEAD)"

    # Branch with one mismatched Compose image ref (demo-app:0.2 instead of :0.1)
    git -C "${rel_work}" checkout -q -b "bad/compose-demo-mismatch" "${sha_rel_01}"
    sed -i.bak 's/infracture-demo-app:0\.1/infracture-demo-app:0.2/' "${rel_work}/docker/docker-compose.yml" && rm -f "${rel_work}/docker/docker-compose.yml.bak"
    git -C "${rel_work}" add docker/docker-compose.yml
    git -C "${rel_work}" commit -q -m "bad demo-app compose tag"
    local sha_bad_compose_demo
    sha_bad_compose_demo="$(git -C "${rel_work}" rev-parse HEAD)"

    # Branch with mismatched load-balancer Compose tag (F4-O2)
    git -C "${rel_work}" checkout -q -b "bad/compose-lb-mismatch" "${sha_rel_01}"
    sed -i.bak 's/infracture-load-balancer:0\.1/infracture-load-balancer:0.2/' "${rel_work}/docker/docker-compose.yml" && rm -f "${rel_work}/docker/docker-compose.yml.bak"
    git -C "${rel_work}" add docker/docker-compose.yml
    git -C "${rel_work}" commit -q -m "bad load-balancer compose tag"
    local sha_bad_compose_lb
    sha_bad_compose_lb="$(git -C "${rel_work}" rev-parse HEAD)"

    # Branch with mismatched load-generator Compose tag (F4-O2)
    git -C "${rel_work}" checkout -q -b "bad/compose-lg-mismatch" "${sha_rel_01}"
    sed -i.bak 's/infracture-load-generator:0\.1/infracture-load-generator:0.2/' "${rel_work}/docker/docker-compose.yml" && rm -f "${rel_work}/docker/docker-compose.yml.bak"
    git -C "${rel_work}" add docker/docker-compose.yml
    git -C "${rel_work}" commit -q -m "bad load-generator compose tag"
    local sha_bad_compose_lg
    sha_bad_compose_lg="$(git -C "${rel_work}" rev-parse HEAD)"

    # Branch with infracture:0.1.0 instead of :0.1 in Compose
    git -C "${rel_work}" checkout -q -b "bad/compose-app-010" "${sha_rel_01}"
    sed -i.bak 's/pruizz\/infracture:0\.1$/pruizz\/infracture:0.1.0/' "${rel_work}/docker/docker-compose.yml" && rm -f "${rel_work}/docker/docker-compose.yml.bak"
    git -C "${rel_work}" add docker/docker-compose.yml
    git -C "${rel_work}" commit -q -m "bad app compose tag 0.1.0"
    local sha_bad_compose_app
    sha_bad_compose_app="$(git -C "${rel_work}" rev-parse HEAD)"

    # Branch missing frontend/package.json
    git -C "${rel_work}" checkout -q -b "bad/no-pkg" "${sha_rel_01}"
    git -C "${rel_work}" rm -q frontend/package.json
    git -C "${rel_work}" commit -q -m "missing package.json"
    local sha_no_pkg
    sha_no_pkg="$(git -C "${rel_work}" rev-parse HEAD)"

    git -C "${rel_work}" push -q --all origin
    git -C "${rel_work}" push -q --tags origin
    git clone -q "${rel_origin}" "${rel_clone}"

    # 1. Annotated tag 0.1 resolves exact pinned commit even AFTER main advanced to 0.2.0-SNAPSHOT/0.2.0/:0.2
    #    Pass --default-branch "0.1" (matching github.ref_name on real release events, F4-M1) to prove it is ignored.
    local out
    out="$("${script}" \
        --repo "${rel_clone}" \
        --event-name "release" \
        --tag-name "0.1" \
        --default-branch "0.1" \
        --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" source_branch)" "refs/tags/0.1" "resolve-release sets source_branch=refs/tags/0.1"
    assert_eq "$(get_kv "${out}" commit_sha)" "${sha_rel_01}" "resolve-release peels annotated tag 0.1 to exact pinned SHA even after main advances"
    assert_eq "$(get_kv "${out}" app_version)" "0.1.0" "resolve-release confirms app_version=0.1.0"
    assert_eq "$(get_kv "${out}" build_date)" "${fixed_now}" "resolve-release preserves UTC build_date"
    assert_eq "$(get_kv "${out}" image_tags)" "0.1.0,0.1,latest" "resolve-release emits image_tags=0.1.0,0.1,latest"
    assert_eq "$(get_kv "${out}" compose_tags)" "0.1,latest" "resolve-release emits compose_tags=0.1,latest"

    # Also test lightweight tag 0.1 and --github-output
    local lw_origin="${TMP_ROOT}/release-lw-origin.git"
    local lw_work="${TMP_ROOT}/release-lw-work"
    local lw_clone="${TMP_ROOT}/release-lw-clone"
    git init --bare -b main -q "${lw_origin}"
    git clone -q "${ORIGIN_DIR}" "${lw_work}"
    git -C "${lw_work}" checkout -q -B main "${sha_rel_01}"
    git -C "${lw_work}" tag "0.1" "${sha_rel_01}"
    git -C "${lw_work}" remote set-url origin "${lw_origin}"
    git -C "${lw_work}" push -q origin main
    git -C "${lw_work}" push -q --tags origin
    git clone -q "${lw_origin}" "${lw_clone}"

    local rel_gh_out="${TMP_ROOT}/release-github-output.txt"
    : > "${rel_gh_out}"
    "${script}" \
        --repo "${lw_clone}" \
        --event-name "release" \
        --tag-name "0.1" \
        --now "${fixed_now}" \
        --github-output "${rel_gh_out}"
    out="$(cat "${rel_gh_out}")"
    assert_eq "$(get_kv "${out}" commit_sha)" "${sha_rel_01}" "resolve-release handles lightweight tag and writes --github-output"
    assert_eq "$(get_kv "${out}" image_tags)" "0.1.0,0.1,latest" "resolve-release --github-output writes image_tags"
    assert_eq "$(get_kv "${out}" compose_tags)" "0.1,latest" "resolve-release --github-output writes compose_tags"

    # 2. Controlled workflow_dispatch dry-run works BEFORE any Git tag exists (on branch tip or explicit SHA)
    out="$("${script}" \
        --repo "${CLONE_DIR}" \
        --event-name "workflow_dispatch" \
        --tag-name "0.1" \
        --default-branch "main" \
        --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" commit_sha)" "${SHA_MAIN_LATEST}" "resolve-release workflow_dispatch resolves branch tip without needing a Git tag"
    assert_eq "$(get_kv "${out}" image_tags)" "0.1.0,0.1,latest" "resolve-release workflow_dispatch emits image_tags"
    assert_eq "$(get_kv "${out}" compose_tags)" "0.1,latest" "resolve-release workflow_dispatch emits compose_tags"

    out="$("${script}" \
        --repo "${rel_clone}" \
        --event-name "workflow_dispatch" \
        --tag-name "0.1" \
        --default-branch "main" \
        --commit "${sha_rel_01:0:10}" \
        --now "${fixed_now}")"
    assert_eq "$(get_kv "${out}" commit_sha)" "${sha_rel_01}" "resolve-release workflow_dispatch resolves explicit ancestor SHA after main advanced"

    # 3. Negative cases (all fail closed before build/publish)
    assert_fails "resolve-release rejects post-release 0.2.0-SNAPSHOT main tip for tag 0.1" \
        "${script}" --repo "${rel_clone}" --event-name "workflow_dispatch" --tag-name "0.1" --default-branch "main" --now "${fixed_now}"
    assert_fails "resolve-release rejects post-release 0.2.0-SNAPSHOT main tip for tag 0.2" \
        "${script}" --repo "${rel_clone}" --event-name "workflow_dispatch" --tag-name "0.2" --default-branch "main" --now "${fixed_now}"
    assert_fails "resolve-release rejects v-prefixed tag v0.1" \
        "${script}" --repo "${rel_clone}" --event-name "release" --tag-name "v0.1" --now "${fixed_now}"
    assert_fails "resolve-release rejects 3-part Git tag 0.1.0" \
        "${script}" --repo "${rel_clone}" --event-name "release" --tag-name "0.1.0" --now "${fixed_now}"
    assert_fails "resolve-release rejects multi-line tag input (O6)" \
        "${script}" --repo "${rel_clone}" --event-name "workflow_dispatch" --tag-name $'0.1\nevil=1' --default-branch "main" --commit "${sha_rel_01}" --now "${fixed_now}"
    assert_fails "resolve-release rejects --commit on release event" \
        "${script}" --repo "${rel_clone}" --event-name "release" --tag-name "0.1" --commit "${sha_rel_01}" --now "${fixed_now}"
    assert_fails "resolve-release rejects unsupported event name" \
        "${script}" --repo "${rel_clone}" --event-name "push" --tag-name "0.1" --now "${fixed_now}"
    assert_fails "resolve-release rejects tag on unmerged branch (not ancestor of origin/main)" \
        "${script}" --repo "${rel_clone}" --event-name "release" --tag-name "0.9" --now "${fixed_now}"
    assert_fails "resolve-release rejects missing tag in release mode" \
        "${script}" --repo "${CLONE_DIR}" --event-name "release" --tag-name "0.1" --now "${fixed_now}"
    assert_fails "resolve-release rejects package.json version mismatch" \
        "${script}" --repo "${rel_clone}" --event-name "workflow_dispatch" --tag-name "0.1" --default-branch "bad/pkg-mismatch" --commit "${sha_bad_pkg}" --now "${fixed_now}"
    assert_fails "resolve-release rejects mismatched demo-app Compose tag" \
        "${script}" --repo "${rel_clone}" --event-name "workflow_dispatch" --tag-name "0.1" --default-branch "bad/compose-demo-mismatch" --commit "${sha_bad_compose_demo}" --now "${fixed_now}"
    assert_fails "resolve-release rejects mismatched load-balancer Compose tag (F4-O2)" \
        "${script}" --repo "${rel_clone}" --event-name "workflow_dispatch" --tag-name "0.1" --default-branch "bad/compose-lb-mismatch" --commit "${sha_bad_compose_lb}" --now "${fixed_now}"
    assert_fails "resolve-release rejects mismatched load-generator Compose tag (F4-O2)" \
        "${script}" --repo "${rel_clone}" --event-name "workflow_dispatch" --tag-name "0.1" --default-branch "bad/compose-lg-mismatch" --commit "${sha_bad_compose_lg}" --now "${fixed_now}"
    assert_fails "resolve-release rejects Compose app tag 0.1.0 instead of 0.1" \
        "${script}" --repo "${rel_clone}" --event-name "workflow_dispatch" --tag-name "0.1" --default-branch "bad/compose-app-010" --commit "${sha_bad_compose_app}" --now "${fixed_now}"
    assert_fails "resolve-release rejects commit missing frontend/package.json" \
        "${script}" --repo "${rel_clone}" --event-name "workflow_dispatch" --tag-name "0.1" --default-branch "bad/no-pkg" --commit "${sha_no_pkg}" --now "${fixed_now}"
}

test_assert_tag_commit() {
    local script="${SCRIPTS_DIR}/assert-tag-commit.sh"
    if [ ! -x "${script}" ]; then
        fail "assert-tag-commit.sh exists and is executable"
        return
    fi

    local tag_origin="${TMP_ROOT}/tag-origin.git"
    local tag_work="${TMP_ROOT}/tag-work"
    git init --bare -b main -q "${tag_origin}"
    git clone -q "${ORIGIN_DIR}" "${tag_work}"
    git -C "${tag_work}" config user.email "test@example.com"
    git -C "${tag_work}" config user.name "Test User"
    git -C "${tag_work}" checkout -q -B main "${SHA_MAIN_OLDER}"
    git -C "${tag_work}" remote set-url origin "${tag_origin}"
    git -C "${tag_work}" tag -a "0.1" -m "annotated 0.1" "${SHA_MAIN_OLDER}"
    git -C "${tag_work}" push -q origin main
    git -C "${tag_work}" push -q --tags origin

    # 1. Annotated tag 0.1 passes, even after main advances to a newer commit
    if "${script}" --repo-url "file://${tag_origin}" --tag "0.1" --commit-sha "${SHA_MAIN_OLDER}" >/dev/null 2>&1; then
        pass "assert-tag-commit passes for annotated tag 0.1"
    else
        fail "assert-tag-commit should pass for annotated tag 0.1"
    fi

    git -C "${tag_work}" checkout -q -B main "${SHA_MAIN_LATEST}"
    git -C "${tag_work}" push -q origin main
    if "${script}" --repo-url "file://${tag_origin}" --tag "0.1" --commit-sha "${SHA_MAIN_OLDER}" >/dev/null 2>&1; then
        pass "assert-tag-commit still passes for tag 0.1 after main advances"
    else
        fail "assert-tag-commit should still pass after main advances"
    fi

    # 2. Rejects wrong SHA, missing tag, invalid tag, and multi-line tag (O6)
    assert_fails "assert-tag-commit rejects wrong commit SHA for tag 0.1" \
        "${script}" --repo-url "file://${tag_origin}" --tag "0.1" --commit-sha "${SHA_MAIN_LATEST}"
    assert_fails "assert-tag-commit rejects nonexistent tag 0.2" \
        "${script}" --repo-url "file://${tag_origin}" --tag "0.2" --commit-sha "${SHA_MAIN_LATEST}"
    assert_fails "assert-tag-commit rejects v-prefixed tag" \
        "${script}" --repo-url "file://${tag_origin}" --tag "v0.1" --commit-sha "${SHA_MAIN_OLDER}"
    assert_fails "assert-tag-commit rejects multi-line tag input (O6)" \
        "${script}" --repo-url "file://${tag_origin}" --tag $'0.1\nevil=1' --commit-sha "${SHA_MAIN_OLDER}"

    # 3. M1 anti-regression: pushing higher release tags (including numeric 0.10 > 0.9) blocks older re-runs
    git -C "${tag_work}" tag "0.9" "${SHA_MAIN_OLDER}"
    git -C "${tag_work}" push -q origin "refs/tags/0.9"
    assert_fails "assert-tag-commit rejects older tag 0.1 when higher tag 0.9 exists (M1)" \
        "${script}" --repo-url "file://${tag_origin}" --tag "0.1" --commit-sha "${SHA_MAIN_OLDER}"
    if "${script}" --repo-url "file://${tag_origin}" --tag "0.9" --commit-sha "${SHA_MAIN_OLDER}" >/dev/null 2>&1; then
        pass "assert-tag-commit passes for lightweight highest tag 0.9"
    else
        fail "assert-tag-commit should pass for lightweight highest tag 0.9"
    fi

    git -C "${tag_work}" tag "0.10" "${SHA_MAIN_LATEST}"
    git -C "${tag_work}" push -q origin "refs/tags/0.10"
    assert_fails "assert-tag-commit treats 0.10 as numerically higher than 0.9 (M1)" \
        "${script}" --repo-url "file://${tag_origin}" --tag "0.9" --commit-sha "${SHA_MAIN_OLDER}"
    if "${script}" --repo-url "file://${tag_origin}" --tag "0.10" --commit-sha "${SHA_MAIN_LATEST}" >/dev/null 2>&1; then
        pass "assert-tag-commit passes for numerically highest tag 0.10"
    else
        fail "assert-tag-commit should pass for numerically highest tag 0.10"
    fi

    # 4. Fails closed if tag is deleted or moved
    git -C "${tag_work}" push -q origin ":refs/tags/0.10"
    assert_fails "assert-tag-commit rejects deleted tag" \
        "${script}" --repo-url "file://${tag_origin}" --tag "0.10" --commit-sha "${SHA_MAIN_LATEST}"
}

test_render_oci_compose() {
    local script="${SCRIPTS_DIR}/render-oci-compose.sh"
    if [ ! -x "${script}" ]; then
        fail "render-oci-compose.sh exists and is executable"
        return
    fi

    local tag="feat-home-x-id-20261216-193000Z-${SHA_MAIN_LATEST:0:7}"
    local d_app="sha256:1111111111111111111111111111111111111111111111111111111111111111"
    local d_demo="sha256:2222222222222222222222222222222222222222222222222222222222222222"
    local d_lb="sha256:3333333333333333333333333333333333333333333333333333333333333333"
    local d_lg="sha256:4444444444444444444444444444444444444444444444444444444444444444"

    # Test against a legacy compose file with short-syntax ports AND untrusted branch name.
    local legacy_compose="${TMP_ROOT}/legacy-compose.yml"
    python3 -c '
import pathlib, sys
text = pathlib.Path(sys.argv[1]).read_text()
# Ensure short-syntax port form is tested even after repo compose uses long syntax.
long_block = """    ports:
      - target: 8443
        published: "${INFRACTURE_HTTPS_PORT:-443}"
        host_ip: 127.0.0.1
        protocol: tcp"""
short_block = """    ports:
      - "127.0.0.1:${INFRACTURE_HTTPS_PORT:-443}:8443\""""
if long_block in text:
    text = text.replace(long_block, short_block, 1)
pathlib.Path(sys.argv[2]).write_text(text)
' "${ROOT_DIR}/docker/docker-compose.yml" "${legacy_compose}"

    local rendered="${TMP_ROOT}/rendered-compose.yml"
    "${script}" \
        --source "${legacy_compose}" \
        --output "${rendered}" \
        --namespace "pruizz" \
        --image-tag "${tag}" \
        --channel "manual" \
        --branch 'feat/${HOME},"x";$(id)' \
        --commit "${SHA_MAIN_LATEST}" \
        --build-date "2026-12-16T19:30:00Z" \
        --app-version "0.1.0" \
        --app-digest "${d_app}" \
        --demo-app-digest "${d_demo}" \
        --load-balancer-digest "${d_lb}" \
        --load-generator-digest "${d_lg}"

    # Verify each of the 4 distinct digests via docker compose config --format json,
    # AND verify untrusted branch name is NOT interpolated ($HOME stays literal).
    local cfg_json
    cfg_json="$(docker compose -f "${rendered}" config --format json)"
    python3 -c '
import json, os, sys
cfg = json.loads(sys.argv[1])
tag, sha, d_app, d_demo, d_lb, d_lg = sys.argv[2:8]
svc = cfg["services"]["infracture"]
assert svc["image"] == f"pruizz/infracture:{tag}@{d_app}", svc["image"]
env = svc["environment"]
assert env["INFRACTURE_EXECUTION_HTTP_SERVICE_IMAGE"] == f"pruizz/infracture-demo-app:{tag}@{d_demo}", env["INFRACTURE_EXECUTION_HTTP_SERVICE_IMAGE"]
assert env["INFRACTURE_EXECUTION_LOAD_BALANCER_IMAGE"] == f"pruizz/infracture-load-balancer:{tag}@{d_lb}", env["INFRACTURE_EXECUTION_LOAD_BALANCER_IMAGE"]
assert env["INFRACTURE_EXECUTION_LOAD_GENERATOR_IMAGE"] == f"pruizz/infracture-load-generator:{tag}@{d_lg}", env["INFRACTURE_EXECUTION_LOAD_GENERATOR_IMAGE"]
for mail_key, mail_val in {
    "INFRACTURE_MAIL_HOST": "platform-mail",
    "INFRACTURE_MAIL_PORT": "1025",
    "INFRACTURE_MAIL_ENCRYPTION": "none",
    "INFRACTURE_MAIL_USERNAME": "",
    "INFRACTURE_MAIL_PASSWORD": "",
    "INFRACTURE_MAIL_FROM": "no-reply@infracture.local",
    "INFRACTURE_MAIL_FROM_NAME": "Infracture",
}.items():
    assert mail_key in env, f"missing {mail_key}"
    assert ("" if env[mail_key] is None else str(env[mail_key])) == mail_val, (mail_key, env[mail_key])
assert "platform-mail" not in (svc.get("depends_on") or {}), svc.get("depends_on")
mail_svc = cfg["services"]["platform-mail"]
assert mail_svc["image"].startswith("axllent/mailpit:v") and "@sha256:" in mail_svc["image"], mail_svc["image"]
assert mail_svc.get("restart") == "unless-stopped", mail_svc
assert len(mail_svc["ports"]) == 1 and mail_svc["ports"][0]["host_ip"] == "127.0.0.1" and int(mail_svc["ports"][0]["target"]) == 8025, mail_svc["ports"]
prov = cfg["x-infracture-provenance"]
assert prov["channel"] == "manual", prov
# docker compose config re-escapes literal $ as $$ in its serialized output; confirm $HOME was not expanded.
assert os.environ.get("HOME", "") not in prov["branch"], prov["branch"]
assert prov["branch"].replace("$$", "$") == "feat/${HOME},\"x\";$(id)", prov
assert prov["commit"] == sha, prov
assert prov["tag"] == tag, prov
assert prov["digests"]["infracture"] == d_app, prov
assert prov["digests"]["demo_app"] == d_demo, prov
assert prov["digests"]["load_balancer"] == d_lb, prov
assert prov["digests"]["load_generator"] == d_lg, prov
' "${cfg_json}" "${tag}" "${SHA_MAIN_LATEST}" "${d_app}" "${d_demo}" "${d_lb}" "${d_lg}" \
        && pass "rendered Compose pins all 4 distinct digests and preserves uninterpolated provenance (M3)" \
        || fail "rendered Compose digest or provenance check failed"

    # Also test branch with unbalanced Compose interpolation syntax: feat/${a-b
    local rendered_unbalanced="${TMP_ROOT}/rendered-unbalanced.yml"
    "${script}" \
        --source "${ROOT_DIR}/docker/docker-compose.yml" \
        --output "${rendered_unbalanced}" \
        --namespace "pruizz" \
        --image-tag "feat-a-b-20261216-193000Z-${SHA_MAIN_LATEST:0:7}" \
        --channel "manual" \
        --branch 'feat/${a-b' \
        --commit "${SHA_MAIN_LATEST}" \
        --build-date "2026-12-16T19:30:00Z" \
        --app-version "0.1.0"
    local cfg_unbalanced
    cfg_unbalanced="$(docker compose -f "${rendered_unbalanced}" config --format json)"
    python3 -c '
import json, sys
cfg = json.loads(sys.argv[1])
assert cfg["x-infracture-provenance"]["branch"].replace("$$", "$") == "feat/${a-b", cfg["x-infracture-provenance"]
' "${cfg_unbalanced}" \
        && pass "unbalanced \${a-b branch name survives compose config without error (M3)" \
        || fail "unbalanced \${a-b branch name broke compose config"

    # Raw YAML preserves ${VAR:-default} defaults (not expanded to local env)
    local raw
    raw="$(cat "${rendered}")"
    assert_contains "${raw}" '${POSTGRES_PASSWORD:-infracture_local}' "rendered Compose preserves POSTGRES_PASSWORD placeholder"
    assert_contains "${raw}" '${INFRACTURE_HTTPS_PORT:-443}' "rendered Compose preserves INFRACTURE_HTTPS_PORT placeholder"
    assert_contains "${raw}" '${INFRACTURE_MAIL_UI_PORT:-8025}' "rendered Compose preserves INFRACTURE_MAIL_UI_PORT placeholder"

    # Real docker compose publish --dry-run --yes with stdin closed MUST exit 0 and print "published" (B1)
    local dry_out
    dry_out="$(docker compose -f "${rendered}" publish --dry-run --yes "docker.io/pruizz/infracture-compose:${tag}" </dev/null 2>&1)" \
        || { printf '%s\n' "${dry_out}" >&2; fail "rendered Compose publish dry-run failed"; return; }
    assert_contains "${dry_out}" "published" "docker compose publish --dry-run --yes with closed stdin reaches published (B1)"

    # Repo's own docker-compose.yml and docker-compose-dev.yml pass publish --dry-run --yes with closed stdin
    local repo_dry
    repo_dry="$(docker compose -f "${ROOT_DIR}/docker/docker-compose.yml" publish --dry-run --yes "docker.io/pruizz/infracture-compose:0.1" </dev/null 2>&1)" \
        || { printf '%s\n' "${repo_dry}" >&2; fail "docker/docker-compose.yml publish dry-run failed"; return; }
    assert_contains "${repo_dry}" "published" "docker/docker-compose.yml passes publish --dry-run --yes"
    repo_dry="$(docker compose -f "${ROOT_DIR}/docker/docker-compose-dev.yml" publish --dry-run --yes "docker.io/pruizz/infracture-compose:dev" </dev/null 2>&1)" \
        || { printf '%s\n' "${repo_dry}" >&2; fail "docker/docker-compose-dev.yml publish dry-run failed"; return; }
    assert_contains "${repo_dry}" "published" "docker/docker-compose-dev.yml passes publish --dry-run --yes"

    # Render dev channel from docker/docker-compose-dev.yml and verify parity with docker/docker-compose.yml (N2)
    local rendered_dev="${TMP_ROOT}/rendered-dev-compose.yml"
    local rendered_dev_from_stable="${TMP_ROOT}/rendered-dev-from-stable.yml"
    "${script}" \
        --source "${ROOT_DIR}/docker/docker-compose-dev.yml" \
        --output "${rendered_dev}" \
        --namespace "pruizz" \
        --image-tag "dev" \
        --channel "dev" \
        --branch "main" \
        --commit "${SHA_MAIN_LATEST}" \
        --build-date "2026-12-18T19:30:00Z" \
        --app-version "0.1.0" \
        --app-digest "${d_app}" \
        --demo-app-digest "${d_demo}" \
        --load-balancer-digest "${d_lb}" \
        --load-generator-digest "${d_lg}"
    "${script}" \
        --source "${ROOT_DIR}/docker/docker-compose.yml" \
        --output "${rendered_dev_from_stable}" \
        --namespace "pruizz" \
        --image-tag "dev" \
        --channel "dev" \
        --branch "main" \
        --commit "${SHA_MAIN_LATEST}" \
        --build-date "2026-12-18T19:30:00Z" \
        --app-version "0.1.0" \
        --app-digest "${d_app}" \
        --demo-app-digest "${d_demo}" \
        --load-balancer-digest "${d_lb}" \
        --load-generator-digest "${d_lg}"

    local cfg_dev_json
    cfg_dev_json="$(docker compose -f "${rendered_dev}" config --format json)"
    python3 -c '
import json, pathlib, sys
cfg = json.loads(sys.argv[1])
sha, d_app, d_demo, d_lb, d_lg = sys.argv[2:7]
svc = cfg["services"]["infracture"]
assert svc["image"] == f"pruizz/infracture:dev@{d_app}", svc["image"]
env = svc["environment"]
assert env["INFRACTURE_EXECUTION_HTTP_SERVICE_IMAGE"] == f"pruizz/infracture-demo-app:dev@{d_demo}", env
assert env["INFRACTURE_EXECUTION_LOAD_BALANCER_IMAGE"] == f"pruizz/infracture-load-balancer:dev@{d_lb}", env
assert env["INFRACTURE_EXECUTION_LOAD_GENERATOR_IMAGE"] == f"pruizz/infracture-load-generator:dev@{d_lg}", env
prov = cfg["x-infracture-provenance"]
assert prov["channel"] == "dev", prov
assert prov["branch"] == "main", prov
assert prov["commit"] == sha, prov
assert prov["tag"] == "dev", prov

def strip_header(path: str) -> str:
    lines = pathlib.Path(path).read_text(encoding="utf-8").splitlines()
    idx = 0
    while idx < len(lines) and (lines[idx].startswith("#") or lines[idx].strip() == ""):
        idx += 1
    return "\n".join(lines[idx:])

assert strip_header(sys.argv[7]) == strip_header(sys.argv[8]), "dev and stable compose diverge beyond header comments"
' "${cfg_dev_json}" "${SHA_MAIN_LATEST}" "${d_app}" "${d_demo}" "${d_lb}" "${d_lg}" "${rendered_dev}" "${rendered_dev_from_stable}" \
        && pass "dev Compose render pins all 4 digests and matches stable Compose structure" \
        || fail "dev Compose render or parity check failed"

    local dev_dry
    dev_dry="$(docker compose -f "${rendered_dev}" publish --dry-run --yes "docker.io/pruizz/infracture-compose:dev" </dev/null 2>&1)" \
        || { printf '%s\n' "${dev_dry}" >&2; fail "rendered dev Compose publish dry-run failed"; return; }
    assert_contains "${dev_dry}" "published" "rendered dev Compose passes publish --dry-run --yes"

    # Render release channel (0.1 image tag, 0.1.0 app_version, refs/tags/0.1 provenance) and dry-run both 0.1 and latest
    local rendered_rel="${TMP_ROOT}/rendered-release-compose.yml"
    "${script}" \
        --source "${ROOT_DIR}/docker/docker-compose.yml" \
        --output "${rendered_rel}" \
        --namespace "pruizz" \
        --image-tag "0.1" \
        --channel "release" \
        --branch "refs/tags/0.1" \
        --commit "${SHA_MAIN_LATEST}" \
        --build-date "2026-12-18T21:00:00Z" \
        --app-version "0.1.0" \
        --app-digest "${d_app}" \
        --demo-app-digest "${d_demo}" \
        --load-balancer-digest "${d_lb}" \
        --load-generator-digest "${d_lg}"

    local cfg_rel_json
    cfg_rel_json="$(docker compose -f "${rendered_rel}" config --format json)"
    python3 -c '
import json, sys
cfg = json.loads(sys.argv[1])
sha, d_app, d_demo, d_lb, d_lg = sys.argv[2:7]
svc = cfg["services"]["infracture"]
assert svc["image"] == f"pruizz/infracture:0.1@{d_app}", svc["image"]
env = svc["environment"]
assert env["INFRACTURE_EXECUTION_HTTP_SERVICE_IMAGE"] == f"pruizz/infracture-demo-app:0.1@{d_demo}", env
assert env["INFRACTURE_EXECUTION_LOAD_BALANCER_IMAGE"] == f"pruizz/infracture-load-balancer:0.1@{d_lb}", env
assert env["INFRACTURE_EXECUTION_LOAD_GENERATOR_IMAGE"] == f"pruizz/infracture-load-generator:0.1@{d_lg}", env
prov = cfg["x-infracture-provenance"]
assert prov["channel"] == "release", prov
assert prov["branch"] == "refs/tags/0.1", prov
assert prov["commit"] == sha, prov
assert prov["tag"] == "0.1", prov
assert prov["app_version"] == "0.1.0", prov
' "${cfg_rel_json}" "${SHA_MAIN_LATEST}" "${d_app}" "${d_demo}" "${d_lb}" "${d_lg}" \
        && pass "release Compose render pins :0.1@digest and records 0.1.0 app_version + refs/tags/0.1 provenance" \
        || fail "release Compose render check failed"

    local rel_dry
    for rel_tag in "0.1" "latest"; do
        rel_dry="$(docker compose -f "${rendered_rel}" publish --dry-run --yes "docker.io/pruizz/infracture-compose:${rel_tag}" </dev/null 2>&1)" \
            || { printf '%s\n' "${rel_dry}" >&2; fail "rendered release Compose publish dry-run failed for :${rel_tag}"; return; }
        assert_contains "${rel_dry}" "published" "rendered release Compose passes publish --dry-run --yes for :${rel_tag}"
    done
}

test_verify_published_artifacts_logic() {
    local script="${SCRIPTS_DIR}/verify-published-artifacts.sh"
    if [ ! -x "${script}" ]; then
        fail "verify-published-artifacts.sh exists and is executable"
        return
    fi

    # Build a strict fake docker CLI in PATH that rejects any unexpected reference,
    # enforces anonymous DOCKER_CONFIG with cli-plugins preserved, and logs every call.
    local fake_bin="${TMP_ROOT}/fake-bin"
    local orig_docker_cfg="${TMP_ROOT}/orig-docker-config"
    mkdir -p "${fake_bin}" "${orig_docker_cfg}/cli-plugins"
    printf '{"auths":{"https://index.docker.io/v1/":{"auth":"secret"}}}\n' > "${orig_docker_cfg}/config.json"

    local tag="main-20261216-193000Z-${SHA_MAIN_LATEST:0:7}"
    local d_app="sha256:1111111111111111111111111111111111111111111111111111111111111111"
    local d_demo="sha256:2222222222222222222222222222222222222222222222222222222222222222"
    local d_lb="sha256:3333333333333333333333333333333333333333333333333333333333333333"
    local d_lg="sha256:4444444444444444444444444444444444444444444444444444444444444444"

    local rendered="${TMP_ROOT}/verify-compose.yml"
    "${SCRIPTS_DIR}/render-oci-compose.sh" \
        --source "${ROOT_DIR}/docker/docker-compose.yml" \
        --output "${rendered}" \
        --namespace "pruizz" \
        --image-tag "${tag}" \
        --channel "manual" \
        --branch "main" \
        --commit "${SHA_MAIN_LATEST}" \
        --build-date "2026-12-16T19:30:00Z" \
        --app-version "0.1.0" \
        --app-digest "${d_app}" \
        --demo-app-digest "${d_demo}" \
        --load-balancer-digest "${d_lb}" \
        --load-generator-digest "${d_lg}"
    local compose_json="${TMP_ROOT}/verify-compose.json"
    docker compose -f "${rendered}" config --format json > "${compose_json}"

    local compose_wrong_commit="${TMP_ROOT}/verify-compose-wrong-commit.json"
    python3 -c '
import json, pathlib, sys
cfg = json.loads(pathlib.Path(sys.argv[1]).read_text())
cfg["x-infracture-provenance"]["commit"] = "0" * 40
pathlib.Path(sys.argv[2]).write_text(json.dumps(cfg))
' "${compose_json}" "${compose_wrong_commit}"

    local cfg_ok="${TMP_ROOT}/cfg-ok.json"
    cat > "${cfg_ok}" <<EOF
{
  "linux/amd64": {"config": {"Labels": {"org.opencontainers.image.revision": "${SHA_MAIN_LATEST}"}}},
  "linux/arm64": {"config": {"Labels": {"org.opencontainers.image.revision": "${SHA_MAIN_LATEST}"}}}
}
EOF
    local cfg_bad_arm64="${TMP_ROOT}/cfg-bad-arm64.json"
    cat > "${cfg_bad_arm64}" <<EOF
{
  "linux/amd64": {"config": {"Labels": {"org.opencontainers.image.revision": "${SHA_MAIN_LATEST}"}}},
  "linux/arm64": {"config": {"Labels": {"org.opencontainers.image.revision": "0000000000000000000000000000000000000000"}}}
}
EOF
    local cfg_mailpit_ok="${TMP_ROOT}/cfg-mailpit-ok.json"
    cat > "${cfg_mailpit_ok}" <<'EOF'
{
  "linux/amd64": {"config": {"Labels": {}}},
  "linux/arm64": {"config": {"Labels": {}}}
}
EOF
    local cfg_mailpit_no_arm64="${TMP_ROOT}/cfg-mailpit-no-arm64.json"
    cat > "${cfg_mailpit_no_arm64}" <<'EOF'
{
  "linux/amd64": {"config": {"Labels": {}}}
}
EOF
    local compose_no_mailpit="${TMP_ROOT}/verify-compose-no-mailpit.json"
    local compose_mailpit_unpinned="${TMP_ROOT}/verify-compose-mailpit-unpinned.json"
    local compose_mailpit_exposed="${TMP_ROOT}/verify-compose-mailpit-exposed.json"
    local compose_mailpit_missing_env="${TMP_ROOT}/verify-compose-mailpit-missing-env.json"
    python3 -c '
import copy, json, pathlib, sys
base = json.loads(pathlib.Path(sys.argv[1]).read_text())

legacy = copy.deepcopy(base)
legacy["services"].pop("platform-mail", None)
for k in list(legacy["services"]["infracture"]["environment"].keys()):
    if k.startswith("INFRACTURE_MAIL_"):
        legacy["services"]["infracture"]["environment"].pop(k, None)
pathlib.Path(sys.argv[2]).write_text(json.dumps(legacy))

unpinned = copy.deepcopy(base)
unpinned["services"]["platform-mail"]["image"] = "axllent/mailpit:v1.35.1"
pathlib.Path(sys.argv[3]).write_text(json.dumps(unpinned))

exposed = copy.deepcopy(base)
exposed["services"]["platform-mail"]["ports"][0]["host_ip"] = "0.0.0.0"
pathlib.Path(sys.argv[4]).write_text(json.dumps(exposed))

missing_env = copy.deepcopy(base)
missing_env["services"]["infracture"]["environment"].pop("INFRACTURE_MAIL_ENCRYPTION", None)
pathlib.Path(sys.argv[5]).write_text(json.dumps(missing_env))
' "${compose_json}" "${compose_no_mailpit}" "${compose_mailpit_unpinned}" "${compose_mailpit_exposed}" "${compose_mailpit_missing_env}"

    cat > "${fake_bin}/docker" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
# Verify anonymous DOCKER_CONFIG has no config.json while preserving cli-plugins symlink.
if [ -z "${DOCKER_CONFIG:-}" ] || [ -f "${DOCKER_CONFIG}/config.json" ] || [ ! -L "${DOCKER_CONFIG}/cli-plugins" ]; then
    echo "expected isolated anonymous DOCKER_CONFIG with cli-plugins preserved" >&2
    exit 99
fi
if [ "$1" = "buildx" ] && [ "$2" = "imagetools" ] && [ "$3" = "inspect" ] && [ "$4" = "--format" ]; then
    fmt="$5"
    ref="$6"
    printf 'inspect|%s|%s\n' "${fmt}" "${ref}" >> "${FAKE_CALL_LOG}"
    if [ "${FAKE_FAIL_REF:-}" = "${ref}" ]; then
        echo "unauthorized or missing: ${ref}" >&2
        exit 1
    fi
    if [ "${fmt}" = "{{.Manifest.Digest}}" ]; then
        case "${ref}" in
            "docker.io/pruizz/infracture:${FAKE_TAG}") printf '%s\n' "${FAKE_D_APP}" ;;
            "docker.io/pruizz/infracture-demo-app:${FAKE_TAG}") printf '%s\n' "${FAKE_D_DEMO}" ;;
            "docker.io/pruizz/infracture-load-balancer:${FAKE_TAG}") printf '%s\n' "${FAKE_D_LB}" ;;
            "docker.io/pruizz/infracture-load-generator:${FAKE_TAG}") printf '%s\n' "${FAKE_D_LG}" ;;
            *) echo "unexpected tag ref: ${ref}" >&2; exit 2 ;;
        esac
        exit 0
    fi
    if [ "${fmt}" = "{{json .Image}}" ]; then
        case "${ref}" in
            "docker.io/pruizz/infracture@${FAKE_D_APP}"|\
            "docker.io/pruizz/infracture-demo-app@${FAKE_D_DEMO}"|\
            "docker.io/pruizz/infracture-load-balancer@${FAKE_D_LB}"|\
            "docker.io/pruizz/infracture-load-generator@${FAKE_D_LG}")
                if [ "${FAKE_BAD_REV_REF:-}" = "${ref}" ]; then
                    cat "${FAKE_CFG_BAD}"
                else
                    cat "${FAKE_CFG_OK}"
                fi
                exit 0
                ;;
            docker.io/axllent/mailpit:v*@sha256:*)
                if [ "${FAKE_BAD_MAILPIT:-}" = "1" ]; then
                    cat "${FAKE_CFG_MAILPIT_BAD}"
                else
                    cat "${FAKE_CFG_MAILPIT_OK}"
                fi
                exit 0
                ;;
            *) echo "unexpected digest ref: ${ref}" >&2; exit 2 ;;
        esac
    fi
    exit 2
fi
if [ "$1" = "compose" ] && [ "$2" = "-f" ] && [ "$4" = "config" ] && [ "$5" = "--format" ] && [ "$6" = "json" ]; then
    ref="$3"
    printf 'compose|%s\n' "${ref}" >> "${FAKE_CALL_LOG}"
    if [ "${ref}" != "oci://docker.io/pruizz/infracture-compose:${FAKE_TAG}" ]; then
        echo "unexpected compose ref: ${ref}" >&2
        exit 2
    fi
    cat "${FAKE_COMPOSE_JSON}"
    exit 0
fi
echo "unexpected docker invocation: $*" >&2
exit 2
EOF
    chmod +x "${fake_bin}/docker"

    local call_log="${TMP_ROOT}/verify-calls.log"
    : > "${call_log}"
    if PATH="${fake_bin}:${PATH}" \
        DOCKER_CONFIG="${orig_docker_cfg}" \
        FAKE_CALL_LOG="${call_log}" \
        FAKE_TAG="${tag}" \
        FAKE_D_APP="${d_app}" \
        FAKE_D_DEMO="${d_demo}" \
        FAKE_D_LB="${d_lb}" \
        FAKE_D_LG="${d_lg}" \
        FAKE_CFG_OK="${cfg_ok}" \
        FAKE_CFG_BAD="${cfg_bad_arm64}" \
        FAKE_CFG_MAILPIT_OK="${cfg_mailpit_ok}" \
        FAKE_CFG_MAILPIT_BAD="${cfg_mailpit_no_arm64}" \
        FAKE_COMPOSE_JSON="${compose_json}" \
        "${script}" \
            --namespace "pruizz" \
            --tags "${tag}" \
            --commit-sha "${SHA_MAIN_LATEST}" \
            --app-digest "${d_app}" \
            --demo-app-digest "${d_demo}" \
            --load-balancer-digest "${d_lb}" \
            --load-generator-digest "${d_lg}" >/dev/null 2>&1; then
        local call_count
        call_count="$(wc -l < "${call_log}" | tr -d ' ')"
        assert_eq "${call_count}" "10" "verify-published-artifacts.sh checks all 4 tag digests, 4 multi-arch digest revisions, Compose OCI, and Mailpit multi-arch platforms"
    else
        fail "verify-published-artifacts.sh failed on valid anonymous fixtures"
    fi

    # Compose published before the bundled inbox still passes (9 calls)
    local legacy_call_log="${TMP_ROOT}/verify-legacy-calls.log"
    : > "${legacy_call_log}"
    if PATH="${fake_bin}:${PATH}" \
        DOCKER_CONFIG="${orig_docker_cfg}" \
        FAKE_CALL_LOG="${legacy_call_log}" \
        FAKE_TAG="${tag}" \
        FAKE_D_APP="${d_app}" \
        FAKE_D_DEMO="${d_demo}" \
        FAKE_D_LB="${d_lb}" \
        FAKE_D_LG="${d_lg}" \
        FAKE_CFG_OK="${cfg_ok}" \
        FAKE_CFG_BAD="${cfg_bad_arm64}" \
        FAKE_CFG_MAILPIT_OK="${cfg_mailpit_ok}" \
        FAKE_CFG_MAILPIT_BAD="${cfg_mailpit_no_arm64}" \
        FAKE_COMPOSE_JSON="${compose_no_mailpit}" \
        "${script}" \
            --namespace "pruizz" \
            --tags "${tag}" \
            --commit-sha "${SHA_MAIN_LATEST}" \
            --app-digest "${d_app}" \
            --demo-app-digest "${d_demo}" \
            --load-balancer-digest "${d_lb}" \
            --load-generator-digest "${d_lg}" >/dev/null 2>&1; then
        assert_eq "$(wc -l < "${legacy_call_log}" | tr -d ' ')" "9" "verify-published-artifacts.sh remains compatible with older Compose files without platform-mail"
    else
        fail "verify-published-artifacts.sh failed on older Compose fixture without platform-mail"
    fi

    assert_fails "verify-published-artifacts.sh rejects unpinned platform-mail image" \
        env PATH="${fake_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${call_log}" \
            FAKE_TAG="${tag}" FAKE_D_APP="${d_app}" FAKE_D_DEMO="${d_demo}" FAKE_D_LB="${d_lb}" FAKE_D_LG="${d_lg}" \
            FAKE_CFG_OK="${cfg_ok}" FAKE_CFG_BAD="${cfg_bad_arm64}" \
            FAKE_CFG_MAILPIT_OK="${cfg_mailpit_ok}" FAKE_CFG_MAILPIT_BAD="${cfg_mailpit_no_arm64}" \
            FAKE_COMPOSE_JSON="${compose_mailpit_unpinned}" \
            "${script}" --namespace "pruizz" --tags "${tag}" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    assert_fails "verify-published-artifacts.sh rejects platform-mail bound outside 127.0.0.1" \
        env PATH="${fake_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${call_log}" \
            FAKE_TAG="${tag}" FAKE_D_APP="${d_app}" FAKE_D_DEMO="${d_demo}" FAKE_D_LB="${d_lb}" FAKE_D_LG="${d_lg}" \
            FAKE_CFG_OK="${cfg_ok}" FAKE_CFG_BAD="${cfg_bad_arm64}" \
            FAKE_CFG_MAILPIT_OK="${cfg_mailpit_ok}" FAKE_CFG_MAILPIT_BAD="${cfg_mailpit_no_arm64}" \
            FAKE_COMPOSE_JSON="${compose_mailpit_exposed}" \
            "${script}" --namespace "pruizz" --tags "${tag}" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    assert_fails "verify-published-artifacts.sh rejects missing INFRACTURE_MAIL_* variable in Compose" \
        env PATH="${fake_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${call_log}" \
            FAKE_TAG="${tag}" FAKE_D_APP="${d_app}" FAKE_D_DEMO="${d_demo}" FAKE_D_LB="${d_lb}" FAKE_D_LG="${d_lg}" \
            FAKE_CFG_OK="${cfg_ok}" FAKE_CFG_BAD="${cfg_bad_arm64}" \
            FAKE_CFG_MAILPIT_OK="${cfg_mailpit_ok}" FAKE_CFG_MAILPIT_BAD="${cfg_mailpit_no_arm64}" \
            FAKE_COMPOSE_JSON="${compose_mailpit_missing_env}" \
            "${script}" --namespace "pruizz" --tags "${tag}" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    assert_fails "verify-published-artifacts.sh rejects Mailpit missing linux/arm64 platform" \
        env PATH="${fake_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${call_log}" \
            FAKE_TAG="${tag}" FAKE_D_APP="${d_app}" FAKE_D_DEMO="${d_demo}" FAKE_D_LB="${d_lb}" FAKE_D_LG="${d_lg}" \
            FAKE_CFG_OK="${cfg_ok}" FAKE_CFG_BAD="${cfg_bad_arm64}" \
            FAKE_CFG_MAILPIT_OK="${cfg_mailpit_ok}" FAKE_CFG_MAILPIT_BAD="${cfg_mailpit_no_arm64}" \
            FAKE_BAD_MAILPIT="1" FAKE_COMPOSE_JSON="${compose_json}" \
            "${script}" --namespace "pruizz" --tags "${tag}" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    assert_fails "verify-published-artifacts.sh rejects private/missing demo image" \
        env PATH="${fake_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${call_log}" \
            FAKE_TAG="${tag}" FAKE_D_APP="${d_app}" FAKE_D_DEMO="${d_demo}" FAKE_D_LB="${d_lb}" FAKE_D_LG="${d_lg}" \
            FAKE_CFG_OK="${cfg_ok}" FAKE_CFG_BAD="${cfg_bad_arm64}" FAKE_COMPOSE_JSON="${compose_json}" \
            FAKE_FAIL_REF="docker.io/pruizz/infracture-load-balancer:${tag}" \
            "${script}" --namespace "pruizz" --tags "${tag}" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    assert_fails "verify-published-artifacts.sh rejects mismatched arm64 revision on app image" \
        env PATH="${fake_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${call_log}" \
            FAKE_TAG="${tag}" FAKE_D_APP="${d_app}" FAKE_D_DEMO="${d_demo}" FAKE_D_LB="${d_lb}" FAKE_D_LG="${d_lg}" \
            FAKE_CFG_OK="${cfg_ok}" FAKE_CFG_BAD="${cfg_bad_arm64}" FAKE_COMPOSE_JSON="${compose_json}" \
            FAKE_BAD_REV_REF="docker.io/pruizz/infracture@${d_app}" \
            "${script}" --namespace "pruizz" --tags "${tag}" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    assert_fails "verify-published-artifacts.sh rejects mismatched revision on demo-app image" \
        env PATH="${fake_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${call_log}" \
            FAKE_TAG="${tag}" FAKE_D_APP="${d_app}" FAKE_D_DEMO="${d_demo}" FAKE_D_LB="${d_lb}" FAKE_D_LG="${d_lg}" \
            FAKE_CFG_OK="${cfg_ok}" FAKE_CFG_BAD="${cfg_bad_arm64}" FAKE_COMPOSE_JSON="${compose_json}" \
            FAKE_BAD_REV_REF="docker.io/pruizz/infracture-demo-app@${d_demo}" \
            "${script}" --namespace "pruizz" --tags "${tag}" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    assert_fails "verify-published-artifacts.sh rejects wrong tag digest on demo image" \
        env PATH="${fake_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${call_log}" \
            FAKE_TAG="${tag}" FAKE_D_APP="${d_app}" FAKE_D_DEMO="${d_lb}" FAKE_D_LB="${d_lb}" FAKE_D_LG="${d_lg}" \
            FAKE_CFG_OK="${cfg_ok}" FAKE_CFG_BAD="${cfg_bad_arm64}" FAKE_COMPOSE_JSON="${compose_json}" \
            "${script}" --namespace "pruizz" --tags "${tag}" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    assert_fails "verify-published-artifacts.sh rejects wrong commit inside Compose OCI provenance" \
        env PATH="${fake_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${call_log}" \
            FAKE_TAG="${tag}" FAKE_D_APP="${d_app}" FAKE_D_DEMO="${d_demo}" FAKE_D_LB="${d_lb}" FAKE_D_LG="${d_lg}" \
            FAKE_CFG_OK="${cfg_ok}" FAKE_CFG_BAD="${cfg_bad_arm64}" FAKE_COMPOSE_JSON="${compose_wrong_commit}" \
            "${script}" --namespace "pruizz" --tags "${tag}" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    assert_fails "verify-published-artifacts.sh rejects swapped digest in Compose" \
        env PATH="${fake_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${call_log}" \
            FAKE_TAG="${tag}" FAKE_D_APP="${d_demo}" FAKE_D_DEMO="${d_app}" FAKE_D_LB="${d_lb}" FAKE_D_LG="${d_lg}" \
            FAKE_CFG_OK="${cfg_ok}" FAKE_CFG_BAD="${cfg_bad_arm64}" FAKE_COMPOSE_JSON="${compose_json}" \
            "${script}" --namespace "pruizz" --tags "${tag}" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_demo}" --demo-app-digest "${d_app}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    # Release multi-tag verification with distinct image tags (0.1.0,0.1,latest) vs Compose tags (0.1,latest)
    # and per-tag digest / Compose JSON resolution (M3).
    local rendered_rel="${TMP_ROOT}/verify-release-compose.yml"
    "${SCRIPTS_DIR}/render-oci-compose.sh" \
        --source "${ROOT_DIR}/docker/docker-compose.yml" \
        --output "${rendered_rel}" \
        --namespace "pruizz" \
        --image-tag "0.1" \
        --channel "release" \
        --branch "refs/tags/0.1" \
        --commit "${SHA_MAIN_LATEST}" \
        --build-date "2026-12-18T21:00:00Z" \
        --app-version "0.1.0" \
        --app-digest "${d_app}" \
        --demo-app-digest "${d_demo}" \
        --load-balancer-digest "${d_lb}" \
        --load-generator-digest "${d_lg}"
    local rel_compose_json="${TMP_ROOT}/verify-release-compose.json"
    docker compose -f "${rendered_rel}" config --format json > "${rel_compose_json}"

    local rel_compose_wrong_commit="${TMP_ROOT}/verify-release-compose-wrong-commit.json"
    python3 -c '
import json, pathlib, sys
cfg = json.loads(pathlib.Path(sys.argv[1]).read_text())
cfg["x-infracture-provenance"]["commit"] = "0" * 40
pathlib.Path(sys.argv[2]).write_text(json.dumps(cfg))
' "${rel_compose_json}" "${rel_compose_wrong_commit}"

    local rel_compose_wrong_tag="${TMP_ROOT}/verify-release-compose-wrong-tag.json"
    python3 -c '
import json, pathlib, sys
cfg = json.loads(pathlib.Path(sys.argv[1]).read_text())
cfg["x-infracture-provenance"]["tag"] = "0.1.0"
pathlib.Path(sys.argv[2]).write_text(json.dumps(cfg))
' "${rel_compose_json}" "${rel_compose_wrong_tag}"

    local fake_rel_bin="${TMP_ROOT}/fake-rel-bin"
    local rel_state="${TMP_ROOT}/fake-rel-state"
    mkdir -p "${fake_rel_bin}" "${rel_state}"

    reset_rel_state() {
        rm -rf "${rel_state}"
        mkdir -p "${rel_state}"
        for t in "0.1.0" "0.1" "latest"; do
            printf '%s\n' "${d_app}" > "${rel_state}/img_infracture_${t}"
            printf '%s\n' "${d_demo}" > "${rel_state}/img_infracture-demo-app_${t}"
            printf '%s\n' "${d_lb}" > "${rel_state}/img_infracture-load-balancer_${t}"
            printf '%s\n' "${d_lg}" > "${rel_state}/img_infracture-load-generator_${t}"
        done
        cp "${rel_compose_json}" "${rel_state}/compose_0.1.json"
        cp "${rel_compose_json}" "${rel_state}/compose_latest.json"
    }

    cat > "${fake_rel_bin}/docker" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [ -z "${DOCKER_CONFIG:-}" ] || [ -f "${DOCKER_CONFIG}/config.json" ] || [ ! -L "${DOCKER_CONFIG}/cli-plugins" ]; then
    echo "expected isolated anonymous DOCKER_CONFIG with cli-plugins preserved" >&2
    exit 99
fi
if [ "$1" = "buildx" ] && [ "$2" = "imagetools" ] && [ "$3" = "inspect" ] && [ "$4" = "--format" ]; then
    fmt="$5"
    ref="$6"
    printf 'inspect|%s|%s\n' "${fmt}" "${ref}" >> "${FAKE_CALL_LOG}"
    if [ "${fmt}" = "{{.Manifest.Digest}}" ]; then
        repo_tag="${ref#docker.io/pruizz/}"
        repo="${repo_tag%:*}"
        tag="${repo_tag##*:}"
        f="${FAKE_STATE_DIR}/img_${repo}_${tag}"
        [ -f "${f}" ] || { echo "unexpected tag ref: ${ref}" >&2; exit 2; }
        cat "${f}"
        exit 0
    fi
    if [ "${fmt}" = "{{json .Image}}" ]; then
        cat "${FAKE_CFG_OK}"
        exit 0
    fi
    exit 2
fi
if [ "$1" = "compose" ] && [ "$2" = "-f" ] && [ "$4" = "config" ] && [ "$5" = "--format" ] && [ "$6" = "json" ]; then
    ref="$3"
    printf 'compose|%s\n' "${ref}" >> "${FAKE_CALL_LOG}"
    tag="${ref#oci://docker.io/pruizz/infracture-compose:}"
    f="${FAKE_STATE_DIR}/compose_${tag}.json"
    [ -f "${f}" ] || { echo "unexpected compose ref: ${ref}" >&2; exit 2; }
    cat "${f}"
    exit 0
fi
echo "unexpected docker invocation: $*" >&2
exit 2
EOF
    chmod +x "${fake_rel_bin}/docker"

    reset_rel_state
    local rel_call_log="${TMP_ROOT}/verify-rel-calls.log"
    : > "${rel_call_log}"
    if PATH="${fake_rel_bin}:${PATH}" \
        DOCKER_CONFIG="${orig_docker_cfg}" \
        FAKE_CALL_LOG="${rel_call_log}" \
        FAKE_STATE_DIR="${rel_state}" \
        FAKE_CFG_OK="${cfg_ok}" \
        "${script}" \
            --namespace "pruizz" \
            --tags "0.1.0,0.1,latest" \
            --compose-tags "0.1,latest" \
            --commit-sha "${SHA_MAIN_LATEST}" \
            --app-digest "${d_app}" \
            --demo-app-digest "${d_demo}" \
            --load-balancer-digest "${d_lb}" \
            --load-generator-digest "${d_lg}" >/dev/null 2>&1; then
        local rel_calls
        rel_calls="$(wc -l < "${rel_call_log}" | tr -d ' ')"
        assert_eq "${rel_calls}" "19" "verify-published-artifacts.sh checks 12 image tag digests + 4 multi-arch revisions + 2 Compose OCI tags (0.1, latest) + 1 Mailpit multi-arch check"
        if grep -Fq "infracture-compose:0.1.0" "${rel_call_log}"; then
            fail "verify-published-artifacts.sh must NOT inspect infracture-compose:0.1.0"
        else
            pass "verify-published-artifacts.sh inspects only 0.1 and latest for Compose OCI"
        fi
    else
        fail "verify-published-artifacts.sh failed on valid release multi-tag fixtures"
    fi

    # Alias :0.1 diverges from :0.1.0 digest -> must fail
    reset_rel_state
    printf 'sha256:9999999999999999999999999999999999999999999999999999999999999999\n' > "${rel_state}/img_infracture_0.1"
    assert_fails "verify-published-artifacts.sh rejects alias 0.1 with different digest than 0.1.0" \
        env PATH="${fake_rel_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${rel_call_log}" \
            FAKE_STATE_DIR="${rel_state}" FAKE_CFG_OK="${cfg_ok}" \
            "${script}" --namespace "pruizz" --tags "0.1.0,0.1,latest" --compose-tags "0.1,latest" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    # :latest diverges from :0.1.0 digest -> must fail
    reset_rel_state
    printf 'sha256:9999999999999999999999999999999999999999999999999999999999999999\n' > "${rel_state}/img_infracture-demo-app_latest"
    assert_fails "verify-published-artifacts.sh rejects image latest with different digest than 0.1.0" \
        env PATH="${fake_rel_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${rel_call_log}" \
            FAKE_STATE_DIR="${rel_state}" FAKE_CFG_OK="${cfg_ok}" \
            "${script}" --namespace "pruizz" --tags "0.1.0,0.1,latest" --compose-tags "0.1,latest" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    # Compose :latest diverges from :0.1 -> must fail (M3)
    reset_rel_state
    cp "${rel_compose_wrong_commit}" "${rel_state}/compose_latest.json"
    assert_fails "verify-published-artifacts.sh rejects Compose latest with stale commit while 0.1 is valid (M3)" \
        env PATH="${fake_rel_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${rel_call_log}" \
            FAKE_STATE_DIR="${rel_state}" FAKE_CFG_OK="${cfg_ok}" \
            "${script}" --namespace "pruizz" --tags "0.1.0,0.1,latest" --compose-tags "0.1,latest" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    # Compose :0.1 has wrong provenance tag -> must fail
    reset_rel_state
    cp "${rel_compose_wrong_tag}" "${rel_state}/compose_0.1.json"
    assert_fails "verify-published-artifacts.sh rejects Compose provenance tag mismatch" \
        env PATH="${fake_rel_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${rel_call_log}" \
            FAKE_STATE_DIR="${rel_state}" FAKE_CFG_OK="${cfg_ok}" \
            "${script}" --namespace "pruizz" --tags "0.1.0,0.1,latest" --compose-tags "0.1,latest" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"

    # Primary compose tag absent from image tags -> must fail
    reset_rel_state
    assert_fails "verify-published-artifacts.sh rejects compose primary tag absent from image tags" \
        env PATH="${fake_rel_bin}:${PATH}" DOCKER_CONFIG="${orig_docker_cfg}" FAKE_CALL_LOG="${rel_call_log}" \
            FAKE_STATE_DIR="${rel_state}" FAKE_CFG_OK="${cfg_ok}" \
            "${script}" --namespace "pruizz" --tags "0.1.0,latest" --compose-tags "0.1,latest" --commit-sha "${SHA_MAIN_LATEST}" \
                --app-digest "${d_app}" --demo-app-digest "${d_demo}" --load-balancer-digest "${d_lb}" --load-generator-digest "${d_lg}"
}

# A fake gh answers from files named after what was asked, so no case needs the network.
test_plan_checks() {
    local bin="${TMP_ROOT}/plan-bin" answers="${TMP_ROOT}/plan-answers" out="${TMP_ROOT}/plan-out"
    mkdir -p "${bin}"
    cat > "${bin}/gh" <<'GH'
#!/usr/bin/env bash
url=""
for arg in "$@"; do case "${arg}" in repos/*) url="${arg}" ;; esac; done
case "${url}" in
    */files\?*|repos/o/r/commits/*) name=files ;;
    */git/commits/merge) name=merge ;;
    */git/commits/head) name=head_tree ;;
    */workflows/pull-request-ci.yml/runs*) name=run ;;
    */artifacts*) name=artifacts ;;
esac
cat "${PLAN_ANSWERS}/${name}"
GH
    chmod +x "${bin}/gh"

    # plan <event> <files> [merge "tree head"] [head tree] [run] [coverage artifacts]
    plan() {
        rm -rf "${answers}" "${out}"
        mkdir -p "${answers}"
        printf '%b' "$2" > "${answers}/files"
        printf '%s\n' "${3:-}" > "${answers}/merge"
        printf '%s\n' "${4:-}" > "${answers}/head_tree"
        printf '%s\n' "${5:-}" > "${answers}/run"
        printf '%s\n' "${6:-0}" > "${answers}/artifacts"
        PATH="${bin}:${PATH}" PLAN_ANSWERS="${answers}" "${SCRIPTS_DIR}/plan-checks.sh" \
            --repo o/r --event "$1" --sha merge --pr 1 --github-output "${out}" 2>/dev/null
        paste -sd' ' "${out}"
    }

    local all="tests=true reuse_run=" none="tests=false reuse_run="
    assert_eq "$(plan pull_request 'docs/a.png\nREADME.md\n')" "${none}" "plan-checks skips the suites of a documentation PR"
    assert_eq "$(plan pull_request 'docs/a.md\nbackend/pom.xml\n')" "${all}" "plan-checks runs the suites when a PR also changes code"
    assert_eq "$(plan pull_request 'docs/A.java\nbackend/A.java\n')" "${all}" "plan-checks counts the old name of a file moved to docs"
    assert_eq "$(plan pull_request '')" "${all}" "plan-checks runs the suites when it sees no files"
    assert_eq "$(plan push 'a.ts\n' 'T head' T 77 2)" "tests=false reuse_run=77" "plan-checks reuses the PR run of the same tree on main"
    assert_eq "$(plan push 'a.ts\n' 'T head' OTHER 77 2)" "${all}" "plan-checks runs the suites on main when the tree differs"
    assert_eq "$(plan push 'a.ts\n' 'T' T 77 2)" "${all}" "plan-checks runs the suites of a direct commit to main"
    assert_eq "$(plan push 'a.ts\n' 'T head' T '' 2)" "${all}" "plan-checks runs the suites on main without a successful PR run"
    assert_eq "$(plan push 'a.ts\n' 'T head' T 77 1)" "${all}" "plan-checks runs the suites on main when some coverage is gone"

    printf '#!/usr/bin/env bash\nexit 1\n' > "${bin}/gh"
    assert_fails "plan-checks fails, and so runs the suites, when GitHub does not answer" \
        env PATH="${bin}:${PATH}" "${SCRIPTS_DIR}/plan-checks.sh" --repo o/r --event pull_request --sha merge --pr 1 --github-output "${out}"
}

test_workflows_security_and_structure() {
    ruby -ryaml -rjson -e '
root = ARGV[0]
dist_path = File.join(root, ".github/workflows/publish-distribution.yml")
manual_path = File.join(root, ".github/workflows/publish-manual.yml")
dev_path = File.join(root, ".github/workflows/publish-dev.yml")
release_path = File.join(root, ".github/workflows/publish-release.yml")
action_path = File.join(root, ".github/actions/build-infracture-images/action.yml")
pr_ci_path = File.join(root, ".github/workflows/pull-request-ci.yml")

[dist_path, manual_path, dev_path, release_path, action_path, pr_ci_path].each do |p|
  abort "Missing file: #{p}" unless File.exist?(p)
end

dist = YAML.safe_load(File.read(dist_path), aliases: true)
manual = YAML.safe_load(File.read(manual_path), aliases: true)
dev_wf = YAML.safe_load(File.read(dev_path), aliases: true)
rel_wf = YAML.safe_load(File.read(release_path), aliases: true)
action = YAML.safe_load(File.read(action_path), aliases: true)
pr_ci = YAML.safe_load(File.read(pr_ci_path), aliases: true)

# 1. Trigger contracts (YAML 1.1 loads bare "on" as boolean true)
dist_on = dist["on"] || dist[true]
manual_on = manual["on"] || manual[true]
dev_on = dev_wf["on"] || dev_wf[true]
rel_on = rel_wf["on"] || rel_wf[true]
abort "publish-distribution must trigger on workflow_call" unless dist_on.is_a?(Hash) && dist_on.key?("workflow_call")
abort "publish-distribution must declare optional compose_tags input" unless dist_on.dig("workflow_call", "inputs", "compose_tags", "required") == false
abort "publish-manual must trigger on workflow_dispatch" unless manual_on.is_a?(Hash) && manual_on.key?("workflow_dispatch")
abort "publish-dev must trigger ONLY on workflow_run" unless dev_on.is_a?(Hash) && dev_on.keys == ["workflow_run"]
abort "publish-release must trigger on release and workflow_dispatch only" unless rel_on.is_a?(Hash) && rel_on.keys.sort == %w[release workflow_dispatch]
abort "publish-release release trigger types must be [published]" unless rel_on.dig("release", "types") == ["published"]
rel_dispatch_inputs = rel_on.dig("workflow_dispatch", "inputs") || {}
abort "publish-release workflow_dispatch must NOT expose a publish input" if rel_dispatch_inputs.key?("publish")
abort "publish-release workflow_dispatch must default tag_name to 0.1" unless rel_dispatch_inputs.dig("tag_name", "default") == "0.1"
abort "publish-release permissions must be contents: read" unless rel_wf["permissions"] == { "contents" => "read" }
abort "publish-release must NOT declare top-level concurrency" if rel_wf.key?("concurrency")
wf_run = dev_on["workflow_run"]
abort "publish-dev workflow_run.workflows must match Full CI name" unless wf_run["workflows"] == [pr_ci["name"]]
abort "publish-dev workflow_run.types must be [completed]" unless wf_run["types"] == ["completed"]
abort "publish-dev workflow_run.branches must be [main]" unless wf_run["branches"] == ["main"]
abort "publish-dev must set run-name with workflow_run.head_sha" unless dev_wf["run-name"].to_s.include?("github.event.workflow_run.head_sha")
abort "publish-dev must NOT declare top-level concurrency" if dev_wf.key?("concurrency")
abort "publish-dev permissions must be contents: read" unless dev_wf["permissions"] == { "contents" => "read" }

# 2. B2: fetch-depth: 0 in manual resolve job
resolve_steps = manual.dig("jobs", "resolve", "steps") || []
checkout_step = resolve_steps.find { |s| s["uses"].to_s.start_with?("actions/checkout@") }
abort "resolve job must checkout with fetch-depth: 0" unless checkout_step && checkout_step.dig("with", "fetch-depth") == 0
abort "resolve job checkout must set persist-credentials: false" unless checkout_step.dig("with", "persist-credentials") == false

# 3. AC3: manual and dev callers delegate to shared workflow without copied build/publish steps
pub_job = manual.dig("jobs", "publish")
abort "publish-manual must delegate to ./.github/workflows/publish-distribution.yml" unless pub_job && pub_job["uses"] == "./.github/workflows/publish-distribution.yml"
manual_text = File.read(manual_path)
abort "publish-manual must not duplicate build-push-action" if manual_text.include?("build-push-action")
abort "publish-manual must not duplicate docker compose publish" if manual_text.include?("compose publish")

dev_resolve = dev_wf.dig("jobs", "resolve") || {}
dev_resolve_if = dev_resolve["if"].to_s
abort "publish-dev resolve job must not use || in guard expression" if dev_resolve_if.include?("||")
expected_guards = [
  "github.event.workflow_run.event == '\''push'\''",
  "github.event.workflow_run.head_branch == '\''main'\''",
  "github.event.workflow_run.head_repository.full_name == github.repository",
  "github.event.workflow_run.conclusion == '\''success'\''"
]
guard_clauses = dev_resolve_if.split("&&").map(&:strip)
expected_guards.each do |guard|
  abort "publish-dev resolve job missing && guard clause: #{guard}" unless guard_clauses.include?(guard)
end

dev_resolve_steps = dev_resolve["steps"] || []
dev_checkout = dev_resolve_steps.find { |s| s["uses"].to_s.start_with?("actions/checkout@") }
abort "publish-dev resolve must checkout ref: main with fetch-depth: 0" unless dev_checkout && dev_checkout.dig("with", "ref") == "main" && dev_checkout.dig("with", "fetch-depth") == 0
abort "publish-dev resolve checkout must set persist-credentials: false" unless dev_checkout.dig("with", "persist-credentials") == false
abort "publish-dev resolve must not access secrets.*" if JSON.generate(dev_resolve).include?("secrets.")

dev_target_step = dev_resolve_steps.find { |s| s["id"] == "target" }
abort "publish-dev resolve must define step id: target" unless dev_target_step
abort "publish-dev target step must pass workflow_run.head_sha as TARGET_SHA" unless dev_target_step.dig("env", "TARGET_SHA") == "${{ github.event.workflow_run.head_sha }}"
abort "publish-dev target step must pass workflow_run.event as TRIGGER_EVENT" unless dev_target_step.dig("env", "TRIGGER_EVENT") == "${{ github.event.workflow_run.event }}"
abort "publish-dev target step must pass workflow_run.head_branch as SOURCE_BRANCH" unless dev_target_step.dig("env", "SOURCE_BRANCH") == "${{ github.event.workflow_run.head_branch }}"
abort "publish-dev target step must pass workflow_run.conclusion as TRIGGER_CONCLUSION" unless dev_target_step.dig("env", "TRIGGER_CONCLUSION") == "${{ github.event.workflow_run.conclusion }}"

dev_resolve_outputs = dev_resolve["outputs"] || {}
%w[should_publish source_branch commit_sha build_date app_version].each do |out_key|
  expected_expr = "${{ steps.target.outputs.#{out_key} }}"
  abort "publish-dev resolve output #{out_key} must map to #{expected_expr}" unless dev_resolve_outputs[out_key] == expected_expr
end

dev_pub_job = dev_wf.dig("jobs", "publish") || {}
abort "publish-dev publish job must depend on resolve" unless dev_pub_job["needs"] == "resolve" || dev_pub_job["needs"] == ["resolve"]
abort "publish-dev publish job must gate on should_publish == '\''true'\''" unless dev_pub_job["if"].to_s.strip == "needs.resolve.outputs.should_publish == '\''true'\''"
abort "publish-dev must delegate to ./.github/workflows/publish-distribution.yml" unless dev_pub_job["uses"] == "./.github/workflows/publish-distribution.yml"
abort "publish-dev must pass channel: dev" unless dev_pub_job.dig("with", "channel") == "dev"
abort "publish-dev must pass source_branch from resolve" unless dev_pub_job.dig("with", "source_branch") == "${{ needs.resolve.outputs.source_branch }}"
abort "publish-dev must pass commit_sha from resolve" unless dev_pub_job.dig("with", "commit_sha") == "${{ needs.resolve.outputs.commit_sha }}"
abort "publish-dev must pass app_version from resolve" unless dev_pub_job.dig("with", "app_version") == "${{ needs.resolve.outputs.app_version }}"
abort "publish-dev must pass build_date from resolve" unless dev_pub_job.dig("with", "build_date") == "${{ needs.resolve.outputs.build_date }}"
abort "publish-dev must pass tags: dev" unless dev_pub_job.dig("with", "tags") == "dev"
abort "publish-dev must pass publish: true" unless dev_pub_job.dig("with", "publish") == true
abort "publish-dev must forward secrets.DOCKERHUB_TOKEN" unless dev_pub_job.dig("secrets", "DOCKERHUB_TOKEN") == "${{ secrets.DOCKERHUB_TOKEN }}"
dev_text = File.read(dev_path)
abort "publish-dev must never mention latest (other than ubuntu-latest runner)" if dev_text.gsub("ubuntu-latest", "").downcase.include?("latest")
abort "publish-dev must not duplicate build-push-action" if dev_text.include?("build-push-action")
abort "publish-dev must not duplicate docker compose publish" if dev_text.include?("compose publish")

# 3a. publish-release wiring: non-draft/non-prerelease live publish vs secret-free dry-run preparation (F4-M1)
rel_resolve = rel_wf.dig("jobs", "resolve") || {}
rel_resolve_if = rel_resolve["if"].to_s.gsub(/\s+/, " ").strip
expected_rel_resolve_if = "github.event_name == '\''workflow_dispatch'\'' || (github.event_name == '\''release'\'' && github.event.release.draft == false && github.event.release.prerelease == false)"
abort "publish-release resolve guard mismatch (got #{rel_resolve_if.inspect})" unless rel_resolve_if == expected_rel_resolve_if
rel_resolve_steps = rel_resolve["steps"] || []
rel_checkout = rel_resolve_steps.find { |s| s["uses"].to_s.start_with?("actions/checkout@") }
abort "publish-release resolve must checkout with fetch-depth: 0" unless rel_checkout && rel_checkout.dig("with", "fetch-depth") == 0
abort "publish-release resolve checkout must set persist-credentials: false" unless rel_checkout.dig("with", "persist-credentials") == false
abort "publish-release resolve must not access secrets.*" if JSON.generate(rel_resolve).include?("secrets.")

rel_target_step = rel_resolve_steps.find { |s| s["id"] == "target" }
abort "publish-release resolve must define step id: target" unless rel_target_step
abort "publish-release target step must invoke resolve-release-target.sh" unless rel_target_step["run"].to_s.include?("./scripts/ci/resolve-release-target.sh")
abort "publish-release target step must bind EVENT_NAME" unless rel_target_step.dig("env", "EVENT_NAME") == "${{ github.event_name }}"
abort "publish-release target step must bind TAG_NAME from release.tag_name or inputs.tag_name" unless rel_target_step.dig("env", "TAG_NAME") == "${{ github.event_name == '\''release'\'' && github.event.release.tag_name || inputs.tag_name }}"
abort "publish-release target step must bind COMMIT_INPUT only on workflow_dispatch" unless rel_target_step.dig("env", "COMMIT_INPUT") == "${{ github.event_name == '\''workflow_dispatch'\'' && inputs.commit || '\'''\'' }}"
abort "publish-release target step must bind DEFAULT_BRANCH from github.ref_name" unless rel_target_step.dig("env", "DEFAULT_BRANCH") == "${{ github.ref_name }}"

rel_resolve_outputs = rel_resolve["outputs"] || {}
%w[source_branch commit_sha app_version build_date image_tags compose_tags].each do |out_key|
  expected_expr = "${{ steps.target.outputs.#{out_key} }}"
  abort "publish-release resolve output #{out_key} must map to #{expected_expr}" unless rel_resolve_outputs[out_key] == expected_expr
end

rel_pub_job = rel_wf.dig("jobs", "publish") || {}
abort "publish-release publish job must depend on resolve" unless rel_pub_job["needs"] == "resolve" || rel_pub_job["needs"] == ["resolve"]
rel_pub_if = rel_pub_job["if"].to_s
abort "publish-release publish job must not use || in guard expression" if rel_pub_if.include?("||")
rel_pub_clauses = rel_pub_if.split("&&").map(&:strip)
[
  "github.event_name == '\''release'\''",
  "github.event.release.draft == false",
  "github.event.release.prerelease == false"
].each do |guard|
  abort "publish-release publish job missing && guard clause: #{guard}" unless rel_pub_clauses.include?(guard)
end
abort "publish-release publish must delegate to ./.github/workflows/publish-distribution.yml" unless rel_pub_job["uses"] == "./.github/workflows/publish-distribution.yml"
abort "publish-release publish must pass channel: release" unless rel_pub_job.dig("with", "channel") == "release"
abort "publish-release publish must pass source_branch from resolve" unless rel_pub_job.dig("with", "source_branch") == "${{ needs.resolve.outputs.source_branch }}"
abort "publish-release publish must pass commit_sha from resolve" unless rel_pub_job.dig("with", "commit_sha") == "${{ needs.resolve.outputs.commit_sha }}"
abort "publish-release publish must pass app_version from resolve" unless rel_pub_job.dig("with", "app_version") == "${{ needs.resolve.outputs.app_version }}"
abort "publish-release publish must pass build_date from resolve" unless rel_pub_job.dig("with", "build_date") == "${{ needs.resolve.outputs.build_date }}"
abort "publish-release publish must pass tags from resolve.image_tags" unless rel_pub_job.dig("with", "tags") == "${{ needs.resolve.outputs.image_tags }}"
abort "publish-release publish must pass compose_tags from resolve.compose_tags" unless rel_pub_job.dig("with", "compose_tags") == "${{ needs.resolve.outputs.compose_tags }}"
abort "publish-release publish must pass publish: true" unless rel_pub_job.dig("with", "publish") == true
abort "publish-release publish must forward secrets.DOCKERHUB_TOKEN" unless rel_pub_job.dig("secrets", "DOCKERHUB_TOKEN") == "${{ secrets.DOCKERHUB_TOKEN }}"

rel_dry_job = rel_wf.dig("jobs", "dry-run") || {}
abort "publish-release dry-run job must depend on resolve" unless rel_dry_job["needs"] == "resolve" || rel_dry_job["needs"] == ["resolve"]
abort "publish-release dry-run job must run ONLY on workflow_dispatch" unless rel_dry_job["if"].to_s.strip == "github.event_name == '\''workflow_dispatch'\''"
abort "publish-release dry-run must delegate to ./.github/workflows/publish-distribution.yml" unless rel_dry_job["uses"] == "./.github/workflows/publish-distribution.yml"
abort "publish-release dry-run must pass channel: release" unless rel_dry_job.dig("with", "channel") == "release"
abort "publish-release dry-run must pass source_branch from resolve" unless rel_dry_job.dig("with", "source_branch") == "${{ needs.resolve.outputs.source_branch }}"
abort "publish-release dry-run must pass commit_sha from resolve" unless rel_dry_job.dig("with", "commit_sha") == "${{ needs.resolve.outputs.commit_sha }}"
abort "publish-release dry-run must pass app_version from resolve" unless rel_dry_job.dig("with", "app_version") == "${{ needs.resolve.outputs.app_version }}"
abort "publish-release dry-run must pass build_date from resolve" unless rel_dry_job.dig("with", "build_date") == "${{ needs.resolve.outputs.build_date }}"
abort "publish-release dry-run must pass tags from resolve.image_tags" unless rel_dry_job.dig("with", "tags") == "${{ needs.resolve.outputs.image_tags }}"
abort "publish-release dry-run must pass compose_tags from resolve.compose_tags" unless rel_dry_job.dig("with", "compose_tags") == "${{ needs.resolve.outputs.compose_tags }}"
abort "publish-release dry-run must hardcode publish: false" unless rel_dry_job.dig("with", "publish") == false
abort "publish-release dry-run must NOT declare secrets" if rel_dry_job.key?("secrets") || JSON.generate(rel_dry_job).include?("secrets.")
rel_text = File.read(release_path)
abort "publish-release must not duplicate build-push-action" if rel_text.include?("build-push-action")
abort "publish-release must not duplicate docker compose publish" if rel_text.include?("compose publish")

# 3b. distribution-scripts runs on push to main as well as PRs
pr_dist_job = pr_ci.dig("jobs", "distribution-scripts") || {}
abort "pull-request-ci distribution-scripts must run on push to main as well (remove pull_request-only if)" if pr_dist_job.key?("if")

# 3c. branch protection requires these names, and a skipped job counts as passed: only the plan may skip them
{
  "backend" => ["Backend full tests", "backend-tests"],
  "browser" => ["Browser system tests", "browser-tests"],
  "execution-result" => ["Experiment browser test", "execution"]
}.each do |id, (name, tests)|
  result_job = pr_ci.dig("jobs", id) || {}
  abort "pull-request-ci #{id} must keep the name #{name}" unless result_job["name"] == name
  abort "pull-request-ci #{id} must run even when #{tests} fails" unless result_job["if"].to_s.include?("always()")
  abort "pull-request-ci #{id} must run unless the plan answers false" unless result_job["if"].to_s.include?("needs.plan.outputs.tests != '\''false'\''")
  first_step = (result_job["steps"] || []).first || {}
  abort "pull-request-ci #{id} must first require #{tests} to pass" unless first_step.dig("env", "RESULT") == "${{ needs.#{tests}.result }}" && first_step["run"] == "test \"${RESULT}\" = success"
end
{ "frontend" => "Frontend full tests", "client-server" => "Client-server integration" }.each do |id, name|
  abort "pull-request-ci #{id} must keep the name #{name}" unless pr_ci.dig("jobs", id, "name") == name
end

# 4. B1: explicit Compose v5.8.1 in publish-distribution.yml and pull-request-ci.yml
dist_steps = dist.dig("jobs", "build-and-publish", "steps") || []
compose_step = dist_steps.find { |s| s["uses"].to_s.start_with?("docker/setup-compose-action@") }
abort "publish-distribution must pin docker/setup-compose-action version: v5.8.1" unless compose_step && compose_step.dig("with", "version") == "v5.8.1"

pr_dist_steps = pr_ci.dig("jobs", "distribution-scripts", "steps") || []
pr_compose_step = pr_dist_steps.find { |s| s["uses"].to_s.start_with?("docker/setup-compose-action@") }
abort "pull-request-ci distribution-scripts must pin docker/setup-compose-action version: v5.8.1" unless pr_compose_step && pr_compose_step.dig("with", "version") == "v5.8.1"

# 5. timeout-minutes and channel-scoped concurrency with cancel-in-progress: false
job = dist.dig("jobs", "build-and-publish")
abort "build-and-publish must set timeout-minutes" unless job["timeout-minutes"].is_a?(Integer) && job["timeout-minutes"] > 0
conc = dist["concurrency"] || job["concurrency"]
abort "publish-distribution must configure concurrency with cancel-in-progress: false" unless conc.is_a?(Hash) && conc["cancel-in-progress"] == false
expected_conc_group = "publish-${{ inputs.channel == '\''manual'\'' && inputs.tags || (inputs.publish && inputs.channel || format('\''{0}-dry-run'\'', inputs.channel)) }}"
abort "publish-distribution concurrency.group must serialize by channel and isolate dry-runs (got #{conc["group"].inspect})" unless conc["group"] == expected_conc_group

# 6. M3: zero ${{ ... }} interpolation inside any run: block
check_no_expr_in_run = lambda do |steps, label|
  (steps || []).each do |s|
    next unless s["run"]
    if s["run"].include?("${{")
      abort "M3 violation: #{label} step #{s["name"].inspect} interpolates ${{ in run:"
    end
  end
end
check_no_expr_in_run.call(resolve_steps, "publish-manual/resolve")
check_no_expr_in_run.call(dev_resolve_steps, "publish-dev/resolve")
check_no_expr_in_run.call(rel_resolve_steps, "publish-release/resolve")
check_no_expr_in_run.call(dist_steps, "publish-distribution/build-and-publish")
check_no_expr_in_run.call(action.dig("runs", "steps"), "build-infracture-images")

# 7. B3: secrets.* in publish-distribution appears ONLY in workflow_call.secrets, check-credentials, and docker/login-action
abort "B3 violation: workflow-level env must not reference secrets." if JSON.generate(dist["env"]).include?("secrets.")
abort "B3 violation: job-level env must not reference secrets." if JSON.generate(job["env"]).include?("secrets.")
dist_steps.each do |s|
  blob = JSON.generate(s)
  next unless blob.include?("secrets.")
  allowed = s["uses"].to_s.start_with?("docker/login-action@") || s["id"] == "check-credentials"
  abort "B3 violation: unexpected step #{s["name"].inspect} accesses secrets.*" unless allowed
end

# 8. dev live-tip and release tag-commit assertions run before pre-flight build; pre-flight runs before DockerHub login;
#    validate/publish/verify steps wire compose_tags and app_version properly (M3)
validate_step = dist_steps.find { |s| s["id"] == "validate" }
abort "validate step missing in publish-distribution.yml" unless validate_step
abort "validate step must bind COMPOSE_TAGS from inputs.compose_tags" unless validate_step.dig("env", "COMPOSE_TAGS") == "${{ inputs.compose_tags }}"
abort "validate step must bind APP_VERSION from inputs.app_version" unless validate_step.dig("env", "APP_VERSION") == "${{ inputs.app_version }}"
abort "validate step must pass --compose-tags to validate-publish-inputs.sh" unless validate_step["run"].to_s.include?("--compose-tags \"${COMPOSE_TAGS}\"")
abort "validate step must pass --app-version to validate-publish-inputs.sh" unless validate_step["run"].to_s.include?("--app-version \"${APP_VERSION}\"")

tip_idx = dist_steps.index { |s| s["run"].to_s.include?("assert-branch-tip.sh") && s["if"].to_s.strip == "inputs.channel == '\''dev'\''" }
tag_idx = dist_steps.index { |s| s["run"].to_s.include?("assert-tag-commit.sh") && s["if"].to_s.strip == "inputs.channel == '\''release'\'' && inputs.publish" }
preflight_idx = dist_steps.index { |s| s["uses"] == "./_ci/.github/actions/build-infracture-images" && s.dig("with", "push") == "false" }
login_idx = dist_steps.index { |s| s["uses"].to_s.start_with?("docker/login-action@") }
abort "dev assert-branch-tip.sh step missing in publish-distribution.yml" unless tip_idx
abort "release assert-tag-commit.sh step missing in publish-distribution.yml" unless tag_idx
tip_step = dist_steps[tip_idx]
abort "assert-branch-tip.sh step must not set continue-on-error" if tip_step["continue-on-error"]
abort "assert-branch-tip.sh must check inputs.commit_sha" unless tip_step.dig("env", "COMMIT_SHA") == "${{ inputs.commit_sha }}"
abort "assert-branch-tip.sh must check inputs.source_branch" unless tip_step.dig("env", "SOURCE_BRANCH") == "${{ inputs.source_branch }}"
abort "assert-branch-tip.sh must query github.server_url/github.repository.git" unless tip_step.dig("env", "REPO_URL") == "${{ github.server_url }}/${{ github.repository }}.git"
tag_step = dist_steps[tag_idx]
abort "assert-tag-commit.sh step must not set continue-on-error" if tag_step["continue-on-error"]
abort "assert-tag-commit.sh must check inputs.commit_sha" unless tag_step.dig("env", "COMMIT_SHA") == "${{ inputs.commit_sha }}"
abort "assert-tag-commit.sh must check steps.validate.outputs.primary_tag" unless tag_step.dig("env", "RELEASE_TAG") == "${{ steps.validate.outputs.primary_tag }}"
abort "assert-tag-commit.sh must query github.server_url/github.repository.git" unless tag_step.dig("env", "REPO_URL") == "${{ github.server_url }}/${{ github.repository }}.git"
abort "pre-flight build-infracture-images step with push: \"false\" missing" unless preflight_idx
abort "login step missing" unless login_idx
abort "assert-branch-tip.sh must run before pre-flight build" unless tip_idx < preflight_idx
abort "assert-tag-commit.sh must run before pre-flight build" unless tag_idx < preflight_idx
abort "pre-flight build must run before DockerHub login" unless preflight_idx < login_idx

render_steps = dist_steps.select { |s| s["run"].to_s.include?("render-oci-compose.sh") }
abort "expected 2 render-oci-compose.sh steps in publish-distribution.yml, found #{render_steps.size}" unless render_steps.size == 2
render_steps.each do |s|
  abort "render step #{s["name"].inspect} must bind COMPOSE_SOURCE from steps.validate.outputs.compose_source" unless s.dig("env", "COMPOSE_SOURCE") == "${{ steps.validate.outputs.compose_source }}"
  abort "render step #{s["name"].inspect} must pass --source \"target/${COMPOSE_SOURCE}\"" unless s["run"].to_s.include?("--source \"target/${COMPOSE_SOURCE}\"")
end

compose_pub_step = dist_steps.find { |s| s["run"].to_s.include?("docker compose -f rendered/docker-compose.yml publish") }
abort "compose publish step missing in publish-distribution.yml" unless compose_pub_step
abort "compose publish step must bind COMPOSE_TAGS from steps.validate.outputs.compose_tags" unless compose_pub_step.dig("env", "COMPOSE_TAGS") == "${{ steps.validate.outputs.compose_tags }}"
abort "compose publish step must loop over COMPOSE_TAGS, not TAGS" unless compose_pub_step["run"].to_s.include?("<<< \"${COMPOSE_TAGS}\"")

verify_step = dist_steps.find { |s| s["run"].to_s.include?("verify-published-artifacts.sh") }
abort "verify-published-artifacts.sh step missing in publish-distribution.yml" unless verify_step
abort "verify step must bind COMPOSE_TAGS from steps.validate.outputs.compose_tags" unless verify_step.dig("env", "COMPOSE_TAGS") == "${{ steps.validate.outputs.compose_tags }}"
abort "verify step must pass --compose-tags \"${COMPOSE_TAGS}\"" unless verify_step["run"].to_s.include?("--compose-tags \"${COMPOSE_TAGS}\"")

# 9. F4-O1: every credential/push/publish/verify step is strictly gated by inputs.publish
push_images_step = dist_steps.find { |s| s["uses"] == "./_ci/.github/actions/build-infracture-images" && s.dig("with", "push") == "true" }
check_creds_step = dist_steps.find { |s| s["id"] == "check-credentials" }
login_step = dist_steps[login_idx]
[check_creds_step, login_step, push_images_step, compose_pub_step, verify_step].each do |s|
  abort "missing publish-gated step" unless s
  abort "step #{s["name"].inspect} must be gated by if: inputs.publish" unless s["if"].to_s.strip == "inputs.publish"
end
' "${ROOT_DIR}" \
        && pass "workflow YAML structure, wiring, fetch-depth: 0, Compose v5.8.1, secret isolation, anti-regression guards, and zero run: expressions verified" \
        || fail "workflow YAML security or structure check failed"
}

setup_git_fixture
test_resolve_manual_target
test_resolve_dev_target
test_assert_branch_tip
test_resolve_release_target
test_assert_tag_commit
test_validate_publish_inputs
test_render_oci_compose
test_verify_published_artifacts_logic
test_plan_checks
test_workflows_security_and_structure

printf '\nSummary: %d passed, %d failed\n' "${PASS_COUNT}" "${FAIL_COUNT}"
[ "${FAIL_COUNT}" -eq 0 ]
