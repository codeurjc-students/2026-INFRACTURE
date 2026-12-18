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

    mkdir -p "${work}/backend" "${work}/docker" "${work}/demo-app" "${work}/load-balancer" "${work}/load-generator"
    cat > "${work}/backend/pom.xml" <<'EOF'
<project>
    <groupId>es.codeurjc</groupId>
    <artifactId>infracture-backend</artifactId>
    <version>0.1.0</version>
</project>
EOF
    printf 'FROM scratch\n' > "${work}/docker/Dockerfile"
    printf 'FROM scratch\n' > "${work}/demo-app/Dockerfile"
    printf 'FROM scratch\n' > "${work}/load-balancer/Dockerfile"
    printf 'FROM scratch\n' > "${work}/load-generator/Dockerfile"

    # Commit 1: pre-#119 commit (missing docker/docker-compose.yml).
    git -C "${work}" add .
    git -C "${work}" commit -q -m "pre-compose commit"
    SHA_NO_COMPOSE="$(git -C "${work}" rev-parse HEAD)"

    # Commit 2: older valid main commit with legacy short-syntax ports.
    cp "${ROOT_DIR}/docker/docker-compose.yml" "${work}/docker/docker-compose.yml"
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

    # Verify --github-output writes compose_source for both manual and dev channels
    local val_gh_out="${TMP_ROOT}/validate-github-output.txt"
    : > "${val_gh_out}"
    "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "${valid_tag}" --github-output "${val_gh_out}"
    assert_eq "$(get_kv "$(cat "${val_gh_out}")" compose_source)" "docker/docker-compose.yml" "validate --github-output writes compose_source for manual"
    : > "${val_gh_out}"
    "${script}" --channel "dev" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "dev" --github-output "${val_gh_out}"
    assert_eq "$(get_kv "$(cat "${val_gh_out}")" compose_source)" "docker/docker-compose-dev.yml" "validate --github-output writes compose_source for dev"

    assert_fails "reject dev tag in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "dev"
    assert_fails "reject latest tag in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "latest"
    assert_fails "reject 0.1 tag in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "0.1"
    assert_fails "reject multiple tags in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "${valid_tag},latest"
    assert_fails "reject latest tag in dev channel" \
        "${script}" --channel "dev" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "latest"
    assert_fails "reject dev,latest multi-tag in dev channel" \
        "${script}" --channel "dev" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "dev,latest"
    assert_fails "reject 0.1 tag in dev channel" \
        "${script}" --channel "dev" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "0.1"
    assert_fails "reject manual tag in dev channel" \
        "${script}" --channel "dev" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "${valid_tag}"
    assert_fails "reject non-main branch in dev channel" \
        "${script}" --channel "dev" --source-branch "feature/other" --commit-sha "${SHA_MAIN_LATEST}" --tags "dev"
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
        assert_eq "${call_count}" "9" "verify-published-artifacts.sh checks all 4 tag digests, 4 multi-arch digest revisions, and Compose OCI"
    else
        fail "verify-published-artifacts.sh failed on valid anonymous fixtures"
    fi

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
}

test_workflows_security_and_structure() {
    ruby -ryaml -rjson -e '
root = ARGV[0]
dist_path = File.join(root, ".github/workflows/publish-distribution.yml")
manual_path = File.join(root, ".github/workflows/publish-manual.yml")
dev_path = File.join(root, ".github/workflows/publish-dev.yml")
action_path = File.join(root, ".github/actions/build-infracture-images/action.yml")
pr_ci_path = File.join(root, ".github/workflows/pull-request-ci.yml")

[dist_path, manual_path, dev_path, action_path, pr_ci_path].each do |p|
  abort "Missing file: #{p}" unless File.exist?(p)
end

dist = YAML.safe_load(File.read(dist_path), aliases: true)
manual = YAML.safe_load(File.read(manual_path), aliases: true)
dev_wf = YAML.safe_load(File.read(dev_path), aliases: true)
action = YAML.safe_load(File.read(action_path), aliases: true)
pr_ci = YAML.safe_load(File.read(pr_ci_path), aliases: true)

# 1. Trigger contracts (YAML 1.1 loads bare "on" as boolean true)
dist_on = dist["on"] || dist[true]
manual_on = manual["on"] || manual[true]
dev_on = dev_wf["on"] || dev_wf[true]
abort "publish-distribution must trigger on workflow_call" unless dist_on.is_a?(Hash) && dist_on.key?("workflow_call")
abort "publish-manual must trigger on workflow_dispatch" unless manual_on.is_a?(Hash) && manual_on.key?("workflow_dispatch")
abort "publish-dev must trigger ONLY on workflow_run" unless dev_on.is_a?(Hash) && dev_on.keys == ["workflow_run"]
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

# 3b. distribution-scripts runs on push to main as well as PRs
pr_dist_job = pr_ci.dig("jobs", "distribution-scripts") || {}
abort "pull-request-ci distribution-scripts must run on push to main as well (remove pull_request-only if)" if pr_dist_job.key?("if")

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
expected_conc_group = "publish-${{ inputs.channel == '\''manual'\'' && inputs.tags || inputs.channel }}"
abort "publish-distribution concurrency.group must serialize by channel (got #{conc["group"].inspect})" unless conc["group"] == expected_conc_group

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

# 8. dev live-tip assertion runs before pre-flight build; pre-flight build runs before DockerHub login; both renders use COMPOSE_SOURCE
tip_idx = dist_steps.index { |s| s["run"].to_s.include?("assert-branch-tip.sh") && s["if"].to_s.strip == "inputs.channel == '\''dev'\''" }
preflight_idx = dist_steps.index { |s| s["uses"] == "./_ci/.github/actions/build-infracture-images" && s.dig("with", "push") == "false" }
login_idx = dist_steps.index { |s| s["uses"].to_s.start_with?("docker/login-action@") }
abort "dev assert-branch-tip.sh step missing in publish-distribution.yml" unless tip_idx
tip_step = dist_steps[tip_idx]
abort "assert-branch-tip.sh step must not set continue-on-error" if tip_step["continue-on-error"]
abort "assert-branch-tip.sh must check inputs.commit_sha" unless tip_step.dig("env", "COMMIT_SHA") == "${{ inputs.commit_sha }}"
abort "assert-branch-tip.sh must check inputs.source_branch" unless tip_step.dig("env", "SOURCE_BRANCH") == "${{ inputs.source_branch }}"
abort "assert-branch-tip.sh must query github.server_url/github.repository.git" unless tip_step.dig("env", "REPO_URL") == "${{ github.server_url }}/${{ github.repository }}.git"
abort "pre-flight build-infracture-images step with push: \"false\" missing" unless preflight_idx
abort "login step missing" unless login_idx
abort "assert-branch-tip.sh must run before pre-flight build" unless tip_idx < preflight_idx
abort "pre-flight build must run before DockerHub login" unless preflight_idx < login_idx

render_steps = dist_steps.select { |s| s["run"].to_s.include?("render-oci-compose.sh") }
abort "expected 2 render-oci-compose.sh steps in publish-distribution.yml, found #{render_steps.size}" unless render_steps.size == 2
render_steps.each do |s|
  abort "render step #{s["name"].inspect} must bind COMPOSE_SOURCE from steps.validate.outputs.compose_source" unless s.dig("env", "COMPOSE_SOURCE") == "${{ steps.validate.outputs.compose_source }}"
  abort "render step #{s["name"].inspect} must pass --source \"target/${COMPOSE_SOURCE}\"" unless s["run"].to_s.include?("--source \"target/${COMPOSE_SOURCE}\"")
end
' "${ROOT_DIR}" \
        && pass "workflow YAML structure, wiring, fetch-depth: 0, Compose v5.8.1, secret isolation, anti-regression guards, and zero run: expressions verified" \
        || fail "workflow YAML security or structure check failed"
}

setup_git_fixture
test_resolve_manual_target
test_resolve_dev_target
test_assert_branch_tip
test_validate_publish_inputs
test_render_oci_compose
test_verify_published_artifacts_logic
test_workflows_security_and_structure

printf '\nSummary: %d passed, %d failed\n' "${PASS_COUNT}" "${FAIL_COUNT}"
[ "${FAIL_COUNT}" -eq 0 ]
