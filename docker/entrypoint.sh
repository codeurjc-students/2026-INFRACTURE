#!/bin/sh
# Configures local TLS when SERVER_SSL_ENABLED=true and starts the Infracture JVM.
# Supports three TLS modes:
#   1. Custom PEM pair via INFRACTURE_TLS_CERT_FILE and INFRACTURE_TLS_KEY_FILE (e.g. mkcert)
#   2. Explicit Spring SSL configuration via SERVER_SSL_KEY_STORE or SERVER_SSL_BUNDLE
#   3. Automatic local self-signed PKCS#12 certificate generated with keytool (default)

set -eu

to_resource_uri() {
    case "$1" in
        file:*|classpath:*) printf '%s' "$1" ;;
        *) printf 'file:%s' "$1" ;;
    esac
}

configure_tls() {
    cert_file="${INFRACTURE_TLS_CERT_FILE:-}"
    key_file="${INFRACTURE_TLS_KEY_FILE:-}"

    if [ -n "${cert_file}" ] || [ -n "${key_file}" ]; then
        if [ -z "${cert_file}" ] || [ -z "${key_file}" ]; then
            printf '[infracture] Both INFRACTURE_TLS_CERT_FILE and INFRACTURE_TLS_KEY_FILE must be set.\n' >&2
            exit 1
        fi
        cert_path="${cert_file#file:}"
        key_path="${key_file#file:}"
        if [ ! -r "${cert_path}" ] || [ ! -r "${key_path}" ]; then
            printf '[infracture] Configured TLS certificate or key file is not readable.\n' >&2
            exit 1
        fi
        export SERVER_SSL_BUNDLE="infracture"
        export SPRING_SSL_BUNDLE_PEM_INFRACTURE_KEYSTORE_CERTIFICATE="$(to_resource_uri "${cert_file}")"
        export SPRING_SSL_BUNDLE_PEM_INFRACTURE_KEYSTORE_PRIVATE_KEY="$(to_resource_uri "${key_file}")"
        printf '[infracture] Using custom PEM TLS certificate from %s\n' "${cert_file}"
        return
    fi

    if [ -n "${SERVER_SSL_KEY_STORE:-}" ] || [ -n "${SERVER_SSL_BUNDLE:-}" ]; then
        return
    fi

    tls_dir="${INFRACTURE_TLS_DIR:-/var/lib/infracture/tls}"
    if ! (mkdir -p "${tls_dir}" 2>/dev/null && touch "${tls_dir}/.write-test" 2>/dev/null); then
        tls_dir="/tmp/tls"
        mkdir -p "${tls_dir}"
    else
        rm -f "${tls_dir}/.write-test"
    fi

    keystore="${tls_dir}/keystore.p12"
    passfile="${tls_dir}/keystore.pass"

    if [ -r "${keystore}" ] && [ -r "${passfile}" ]; then
        pass="$(cat "${passfile}")"
        export SERVER_SSL_KEY_STORE="file:${keystore}"
        export SERVER_SSL_KEY_STORE_TYPE="PKCS12"
        export SERVER_SSL_KEY_STORE_ALIAS="infracture"
        export SERVER_SSL_KEY_STORE_PASSWORD="${pass}"
        printf '[infracture] Reusing local self-signed TLS certificate from %s\n' "${keystore}"
        return
    fi

    rm -f "${keystore}" "${passfile}"
    old_umask="$(umask)"
    umask 077
    pass="$(od -An -tx1 -N 24 /dev/urandom | tr -d ' \n')"
    printf '%s' "${pass}" > "${passfile}"
    export SERVER_SSL_KEY_STORE="file:${keystore}"
    export SERVER_SSL_KEY_STORE_TYPE="PKCS12"
    export SERVER_SSL_KEY_STORE_ALIAS="infracture"
    export SERVER_SSL_KEY_STORE_PASSWORD="${pass}"

    keytool -genkeypair \
        -alias infracture \
        -keyalg EC \
        -groupname secp256r1 \
        -sigalg SHA256withECDSA \
        -validity "${INFRACTURE_TLS_VALIDITY_DAYS:-365}" \
        -storetype PKCS12 \
        -keystore "${keystore}" \
        -storepass:env SERVER_SSL_KEY_STORE_PASSWORD \
        -dname "CN=localhost, O=Infracture Local" \
        -ext "SAN=dns:localhost,ip:127.0.0.1" \
        -noprompt >/dev/null
    umask "${old_umask}"

    printf '[infracture] Generated local self-signed TLS certificate for localhost in %s\n' "${keystore}"
}

case "${SERVER_SSL_ENABLED:-false}" in
    true|TRUE|True)
        configure_tls
        ;;
esac

exec java -jar /app/app.jar "$@"
