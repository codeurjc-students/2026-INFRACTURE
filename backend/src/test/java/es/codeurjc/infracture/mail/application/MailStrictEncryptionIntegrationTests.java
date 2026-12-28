package es.codeurjc.infracture.mail.application;

import static io.restassured.RestAssured.given;
import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.restassured.path.json.JsonPath;
import java.io.IOException;
import java.net.InetAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLServerSocket;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManagerFactory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.MountableFile;

@Testcontainers
class MailStrictEncryptionIntegrationTests {

    private static final String MAILPIT_IMAGE =
            "axllent/mailpit:v1.35.1@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721";

    @Container
    static final GenericContainer<?> mailpit = new GenericContainer<>(MAILPIT_IMAGE)
            .withExposedPorts(1025, 8025)
            .waitingFor(Wait.forHttp("/readyz").forPort(8025));

    private Logger deliveryLogger;
    private ListAppender<ILoggingEvent> appender;

    @BeforeEach
    void attachAppender() {
        deliveryLogger = (Logger) LoggerFactory.getLogger(MailDeliveryService.class);
        appender = new ListAppender<>();
        // The mail thread can write while the test reads.
        appender.list = new CopyOnWriteArrayList<>();
        appender.start();
        deliveryLogger.addAppender(appender);
    }

    @AfterEach
    void detachAppender() {
        deliveryLogger.detachAppender(appender);
        appender.stop();
    }

    @Test
    void strictStarttlsRefusesPlainMailpitAndDeliversNothing() throws Exception {
        MailProperties properties = new MailProperties(
                mailpit.getHost(), mailpit.getMappedPort(1025), MailEncryption.STARTTLS, "", "",
                "no-reply@infracture.local", "Infracture");
        JavaMailSender sender = new MailConfiguration().javaMailSender(properties);
        MailDeliveryService delivery = new MailDeliveryService(sender, properties, List.of(Duration.ofMillis(10)));
        try {
            delivery.onMailQueued(new OutgoingMail(
                    "password_changed", 99L, "strict-starttls@example.test",
                    "Should not deliver", "plain", "<p>html</p>"));

            awaitLogContaining("Mail not delivered", "STARTTLS required");
        } finally {
            delivery.shutdown();
        }

        assertThat(messageCountFor(mailpit, "strict-starttls@example.test")).isZero();
    }

    @Test
    void deliversSuccessfullyOverAuthenticatedStarttlsWithVerifiedCertificate() throws Exception {
        TlsMaterial material = generateSelfSignedMaterial();
        try (GenericContainer<?> secureMailpit = new GenericContainer<>(MAILPIT_IMAGE)
                .withCopyFileToContainer(MountableFile.forHostPath(material.certPem()), "/tmp/smtp-cert.pem")
                .withCopyFileToContainer(MountableFile.forHostPath(material.keyPem()), "/tmp/smtp-key.pem")
                .withEnv("MP_SMTP_TLS_CERT", "/tmp/smtp-cert.pem")
                .withEnv("MP_SMTP_TLS_KEY", "/tmp/smtp-key.pem")
                .withEnv("MP_SMTP_REQUIRE_STARTTLS", "1")
                .withEnv("MP_SMTP_AUTH", "infracture:smtp-secret-2026")
                .withExposedPorts(1025, 8025)
                .waitingFor(Wait.forHttp("/readyz").forPort(8025))) {
            secureMailpit.start();

            MailProperties properties = new MailProperties(
                    secureMailpit.getHost(), secureMailpit.getMappedPort(1025), MailEncryption.STARTTLS,
                    "infracture", "smtp-secret-2026", "alerts@example.com", "Infracture");
            JavaMailSenderImpl sender = (JavaMailSenderImpl) new MailConfiguration().javaMailSender(properties);
            // Trust only this ephemeral test certificate while keeping ssl.checkserveridentity=true enabled.
            sender.getJavaMailProperties().put("mail.smtp.ssl.socketFactory",
                    material.clientContext().getSocketFactory());

            MailDeliveryService delivery = new MailDeliveryService(sender, properties, List.of(Duration.ofMillis(10)));
            try {
                delivery.onMailQueued(new OutgoingMail(
                        "password_changed", 101L, "verified-starttls@example.test",
                        "Encrypted delivery", "plain body", "<p>html body</p>"));

                awaitLogContaining("Mail sent", "userId=101");
            } finally {
                delivery.shutdown();
            }

            assertThat(messageCountFor(secureMailpit, "verified-starttls@example.test")).isEqualTo(1);
        } finally {
            material.cleanup();
        }
    }

    @Test
    void implicitTlsRejectsUntrustedSelfSignedCertificateWithoutRetrying() throws Exception {
        TlsMaterial material = generateSelfSignedMaterial();
        try (SSLServerSocket tlsServer = (SSLServerSocket) material.serverContext().getServerSocketFactory()
                .createServerSocket(0, 10, InetAddress.getLoopbackAddress())) {
            Thread acceptor = Thread.ofVirtual().start(() -> {
                while (!tlsServer.isClosed()) {
                    try (SSLSocket socket = (SSLSocket) tlsServer.accept()) {
                        socket.startHandshake();
                    } catch (IOException ignored) {
                        // Handshake fails on untrusted cert or socket close.
                    }
                }
            });

            MailProperties properties = new MailProperties(
                    "127.0.0.1", tlsServer.getLocalPort(), MailEncryption.TLS, "", "",
                    "no-reply@infracture.local", "Infracture");
            JavaMailSender sender = new MailConfiguration().javaMailSender(properties);
            MailDeliveryService delivery = new MailDeliveryService(sender, properties, List.of(Duration.ofMillis(10)));
            try {
                delivery.onMailQueued(new OutgoingMail(
                        "password_changed", 100L, "untrusted-tls@example.test",
                        "Should not deliver", "plain", "<p>html</p>"));

                awaitLogContaining("Mail not delivered", "attempt=1/2", "SSLHandshakeException");
            } finally {
                delivery.shutdown();
            }
            tlsServer.close();
            acceptor.join(1_000);
        } finally {
            material.cleanup();
        }
    }

    private int messageCountFor(GenericContainer<?> container, String recipient) {
        String baseUrl = "http://%s:%d".formatted(container.getHost(), container.getMappedPort(8025));
        JsonPath messages = given().baseUri(baseUrl).get("/api/v1/messages")
                .then().statusCode(200).extract().jsonPath();
        List<String> ids = messages.getList(
                "messages.findAll { it.To.any { t -> t.Address == '" + recipient + "' } }.ID", String.class);
        return ids == null ? 0 : ids.size();
    }

    private void awaitLogContaining(String... fragments) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            boolean matched = appender.list.stream()
                    .map(ILoggingEvent::getFormattedMessage)
                    .anyMatch(msg -> {
                        for (String fragment : fragments) {
                            if (!msg.contains(fragment)) {
                                return false;
                            }
                        }
                        return true;
                    });
            if (matched) {
                return;
            }
            Thread.sleep(50);
        }
        throw new AssertionError("Expected log containing " + List.of(fragments) + " but saw: " + appender.list);
    }

    private record TlsMaterial(Path tempDir, Path certPem, Path keyPem, SSLContext serverContext,
            SSLContext clientContext) {
        void cleanup() throws IOException {
            Files.deleteIfExists(certPem);
            Files.deleteIfExists(keyPem);
            Files.deleteIfExists(tempDir.resolve("keystore.p12"));
            Files.deleteIfExists(tempDir);
        }
    }

    private static TlsMaterial generateSelfSignedMaterial() throws Exception {
        Path tempDir = Files.createTempDirectory("infracture-tls-smtp-");
        Path keystorePath = tempDir.resolve("keystore.p12");
        Path certPem = tempDir.resolve("cert.pem");
        Path keyPem = tempDir.resolve("key.pem");

        String keytool = Path.of(System.getProperty("java.home"), "bin", "keytool").toString();
        runCommand(
                keytool, "-genkeypair", "-alias", "smtp", "-keyalg", "RSA", "-keysize", "2048",
                "-validity", "1", "-storetype", "PKCS12",
                "-keystore", keystorePath.toString(), "-storepass", "changeit",
                "-dname", "CN=localhost", "-ext", "SAN=DNS:localhost,IP:127.0.0.1");

        KeyStore keyStore = KeyStore.getInstance("PKCS12");
        try (var input = Files.newInputStream(keystorePath)) {
            keyStore.load(input, "changeit".toCharArray());
        }

        // Export PEM certificate and PKCS#8 private key directly from Java KeyStore so no openssl binary is needed.
        var cert = keyStore.getCertificate("smtp");
        var privateKey = keyStore.getKey("smtp", "changeit".toCharArray());
        Files.writeString(certPem, toPem("CERTIFICATE", cert.getEncoded()));
        Files.writeString(keyPem, toPem("PRIVATE KEY", privateKey.getEncoded()));

        KeyManagerFactory kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        kmf.init(keyStore, "changeit".toCharArray());
        SSLContext serverContext = SSLContext.getInstance("TLS");
        serverContext.init(kmf.getKeyManagers(), null, null);

        KeyStore trustStore = KeyStore.getInstance(KeyStore.getDefaultType());
        trustStore.load(null, null);
        trustStore.setCertificateEntry("smtp", cert);
        TrustManagerFactory tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        tmf.init(trustStore);
        SSLContext clientContext = SSLContext.getInstance("TLS");
        clientContext.init(null, tmf.getTrustManagers(), null);

        return new TlsMaterial(tempDir, certPem, keyPem, serverContext, clientContext);
    }

    private static String toPem(String type, byte[] der) {
        String encoded = java.util.Base64.getMimeEncoder(64, new byte[] { '\n' }).encodeToString(der);
        return "-----BEGIN " + type + "-----\n" + encoded + "\n-----END " + type + "-----\n";
    }

    private static void runCommand(String... command) throws Exception {
        Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
        assertThat(process.waitFor(15, TimeUnit.SECONDS)).isTrue();
        assertThat(process.exitValue()).isZero();
    }
}
