# Combined image of the Infracture web application (Spring Boot API + static React SPA).
# Build from the repository root:
#   docker build -f docker/Dockerfile -t pruizz/infracture:0.1.0 .

# Frontend stage: build the static React Router SPA (ssr: false) without requiring Node on the user's host.
FROM --platform=$BUILDPLATFORM node:24.24.0-alpine AS frontend-build
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/react-router.config.ts frontend/tsconfig.json frontend/vite.config.ts ./
COPY frontend/public public
COPY frontend/app app
RUN npm run build

# Backend stage: compile the Spring Boot jar with the project's own Maven wrapper.
FROM --platform=$BUILDPLATFORM eclipse-temurin:25-jdk-alpine AS backend-build
WORKDIR /src
COPY backend/.mvn .mvn
COPY backend/mvnw backend/pom.xml ./
RUN ./mvnw -q dependency:go-offline
COPY backend/src src
RUN ./mvnw -q package -DskipTests -Djacoco.skip=true

# Runtime stage: the JRE, the jar, the static SPA and the docker CLI with Compose, which the
# execution engine runs. The CLI reaches Docker only through DOCKER_HOST.
FROM eclipse-temurin:25-jre-alpine

RUN apk add --no-cache docker-cli docker-cli-compose curl \
    && addgroup -S infracture && adduser -S infracture -G infracture \
    && mkdir -p /app/static /var/lib/infracture/tls /var/lib/infracture/security \
    && chown -R infracture:infracture /app /var/lib/infracture

WORKDIR /app
COPY --from=backend-build /src/target/infracture-backend-*.jar /app/app.jar
COPY --from=frontend-build /src/frontend/build/client /app/static
COPY --chmod=755 docker/entrypoint.sh /app/entrypoint.sh

USER infracture
EXPOSE 8080 8443
ENTRYPOINT ["/app/entrypoint.sh"]

# Last, because they change in every commit and would rebuild the layers after them.
ARG APP_VERSION=0.1.0
ARG GIT_COMMIT=unknown
ARG BUILD_DATE=unknown

LABEL org.opencontainers.image.title="Infracture" \
      org.opencontainers.image.description="Local distributed-systems architecture designer and Docker experiment runner" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${GIT_COMMIT}" \
      org.opencontainers.image.created="${BUILD_DATE}" \
      org.opencontainers.image.source="https://github.com/codeurjc-students/2026-INFRACTURE"
