# Build stage: compile the jar with the project's own Maven wrapper.
FROM --platform=$BUILDPLATFORM eclipse-temurin:25-jdk-alpine AS build
WORKDIR /src
COPY .mvn .mvn
COPY mvnw pom.xml ./
RUN ./mvnw -q dependency:go-offline
COPY src src
RUN ./mvnw -q package -DskipTests \
    && java -Djarmode=tools -jar target/infracture-demo-app-0.1.0.jar extract --destination /app

# Runtime stage: only the JRE and the application, run by an unprivileged user.
# No HEALTHCHECK here: the execution plan defines it (wget comes with Alpine).
FROM eclipse-temurin:25-jre-alpine
RUN addgroup -S demo && adduser -S demo -G demo
WORKDIR /app
COPY --from=build /app/lib lib
COPY --from=build /app/infracture-demo-app-0.1.0.jar app.jar
# One start at build time records the loaded classes, which halves the start of every experiment on half a CPU.
# The cache only works with the collector it was recorded with: serial, the one Java already picks below two CPUs.
RUN APP_ROLE=http APP_MODE=STATELESS COMPONENT_NAME=training java -XX:+UseSerialGC -XX:AOTCacheOutput=app.aot \
    -Dspring.context.exit=onRefresh -jar app.jar \
    && test -s app.aot
USER demo
EXPOSE 8080
ENTRYPOINT ["java", "-XX:+UseSerialGC", "-XX:AOTCache=/app/app.aot", "-jar", "/app/app.jar"]
