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

    # Commit 3: latest main commit.
    printf '# latest\n' >> "${work}/docker/Dockerfile"
    git -C "${work}" add docker/Dockerfile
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
    assert_eq "$(get_kv "${out}" branch_label)" '"es.codeurjc.infracture.branch=feat/${HOME},""x"";$(id)"' "validate CSV-quotes untrusted branch label (M3)"

    assert_fails "reject dev tag in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "dev"
    assert_fails "reject latest tag in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "latest"
    assert_fails "reject 0.1 tag in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "0.1"
    assert_fails "reject multiple tags in manual channel" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "${valid_tag},latest"
    assert_fails "reject unknown channel" \
        "${script}" --channel "staging" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "${valid_tag}"
    assert_fails "reject short commit SHA" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST:0:7}" --tags "${valid_tag}"
    assert_fails "reject manual tag whose trailing short SHA disagrees with commit_sha" \
        "${script}" --channel "manual" --source-branch "main" --commit-sha "${SHA_MAIN_LATEST}" --tags "main-20261216-193000Z-0000000"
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
action_path = File.join(root, ".github/actions/build-infracture-images/action.yml")
pr_ci_path = File.join(root, ".github/workflows/pull-request-ci.yml")

[dist_path, manual_path, action_path, pr_ci_path].each do |p|
  abort "Missing file: #{p}" unless File.exist?(p)
end

dist = YAML.safe_load(File.read(dist_path), aliases: true)
manual = YAML.safe_load(File.read(manual_path), aliases: true)
action = YAML.safe_load(File.read(action_path), aliases: true)
pr_ci = YAML.safe_load(File.read(pr_ci_path), aliases: true)

# 1. Trigger contracts (YAML 1.1 loads bare "on" as boolean true)
dist_on = dist["on"] || dist[true]
manual_on = manual["on"] || manual[true]
abort "publish-distribution must trigger on workflow_call" unless dist_on.is_a?(Hash) && dist_on.key?("workflow_call")
abort "publish-manual must trigger on workflow_dispatch" unless manual_on.is_a?(Hash) && manual_on.key?("workflow_dispatch")

# 2. B2: fetch-depth: 0 in manual resolve job
resolve_steps = manual.dig("jobs", "resolve", "steps") || []
checkout_step = resolve_steps.find { |s| s["uses"].to_s.start_with?("actions/checkout@") }
abort "resolve job must checkout with fetch-depth: 0" unless checkout_step && checkout_step.dig("with", "fetch-depth") == 0
abort "resolve job checkout must set persist-credentials: false" unless checkout_step.dig("with", "persist-credentials") == false

# 3. AC3: manual caller delegates to shared workflow without copied build/publish steps
pub_job = manual.dig("jobs", "publish")
abort "publish-manual must delegate to ./.github/workflows/publish-distribution.yml" unless pub_job && pub_job["uses"] == "./.github/workflows/publish-distribution.yml"
manual_text = File.read(manual_path)
abort "publish-manual must not duplicate build-push-action" if manual_text.include?("build-push-action")
abort "publish-manual must not duplicate docker compose publish" if manual_text.include?("compose publish")

# 4. B1: explicit Compose v5.8.1 in publish-distribution.yml and pull-request-ci.yml
dist_steps = dist.dig("jobs", "build-and-publish", "steps") || []
compose_step = dist_steps.find { |s| s["uses"].to_s.start_with?("docker/setup-compose-action@") }
abort "publish-distribution must pin docker/setup-compose-action version: v5.8.1" unless compose_step && compose_step.dig("with", "version") == "v5.8.1"

pr_dist_steps = pr_ci.dig("jobs", "distribution-scripts", "steps") || []
pr_compose_step = pr_dist_steps.find { |s| s["uses"].to_s.start_with?("docker/setup-compose-action@") }
abort "pull-request-ci distribution-scripts must pin docker/setup-compose-action version: v5.8.1" unless pr_compose_step && pr_compose_step.dig("with", "version") == "v5.8.1"

# 5. M2 & AC6: timeout-minutes and concurrency with cancel-in-progress: false
job = dist.dig("jobs", "build-and-publish")
abort "build-and-publish must set timeout-minutes" unless job["timeout-minutes"].is_a?(Integer) && job["timeout-minutes"] > 0
conc = dist["concurrency"] || job["concurrency"]
abort "publish-distribution must configure concurrency with cancel-in-progress: false" unless conc.is_a?(Hash) && conc["cancel-in-progress"] == false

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

# 8. M1: pre-flight build must run with push: "false" BEFORE docker/login-action
preflight_idx = dist_steps.index { |s| s["uses"] == "./_ci/.github/actions/build-infracture-images" && s.dig("with", "push") == "false" }
login_idx = dist_steps.index { |s| s["uses"].to_s.start_with?("docker/login-action@") }
abort "M1 violation: pre-flight build-infracture-images step with push: \"false\" missing" unless preflight_idx
abort "M1 violation: login step missing" unless login_idx
abort "M1 violation: pre-flight build must run before DockerHub login" unless preflight_idx < login_idx
' "${ROOT_DIR}" \
        && pass "workflow YAML structure, fetch-depth: 0, Compose v5.8.1, secret isolation, and zero run: expressions verified" \
        || fail "workflow YAML security or structure check failed"
}

setup_git_fixture
test_resolve_manual_target
test_validate_publish_inputs
test_render_oci_compose
test_verify_published_artifacts_logic
test_workflows_security_and_structure

printf '\nSummary: %d passed, %d failed\n' "${PASS_COUNT}" "${FAIL_COUNT}"
[ "${FAIL_COUNT}" -eq 0 ]
