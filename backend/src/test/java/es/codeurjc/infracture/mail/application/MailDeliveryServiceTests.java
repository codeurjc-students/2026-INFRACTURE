package es.codeurjc.infracture.mail.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import jakarta.mail.Address;
import jakarta.mail.MessagingException;
import jakarta.mail.Multipart;
import jakarta.mail.SendFailedException;
import jakarta.mail.Session;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import java.io.EOFException;
import java.io.IOException;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import javax.net.ssl.SSLHandshakeException;
import org.eclipse.angus.mail.smtp.SMTPSendFailedException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailParseException;
import org.springframework.mail.MailSendException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;

class MailDeliveryServiceTests {

    private static final MailProperties LOCAL_PROPERTIES = new MailProperties(
            "127.0.0.1", 1025, MailEncryption.NONE, "", "", "no-reply@infracture.local", "Infracture");
    private static final OutgoingMail SAMPLE_MAIL = new OutgoingMail(
            "password_changed",
            42L,
            "secret.alice@example.com",
            "Your Infracture password was changed",
            "Plain body SUPER_SECRET_BODY_MARKER",
            "<p>HTML body SUPER_SECRET_BODY_MARKER</p>");

    private Logger deliveryLogger;
    private ListAppender<ILoggingEvent> logAppender;

    @BeforeEach
    void attachLogAppender() {
        deliveryLogger = (Logger) LoggerFactory.getLogger(MailDeliveryService.class);
        logAppender = new ListAppender<>();
        // The mail thread can write while the test reads.
        logAppender.list = new CopyOnWriteArrayList<>();
        logAppender.start();
        deliveryLogger.addAppender(logAppender);
    }

    @AfterEach
    void detachLogAppender() {
        deliveryLogger.detachAppender(logAppender);
        logAppender.stop();
    }

    @Test
    void buildsDirectMultipartAlternativeMessageWithUtf8AndAutoSubmittedHeader() throws Exception {
        JavaMailSender sender = mock(JavaMailSender.class);
        when(sender.createMimeMessage()).thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));
        MailDeliveryService service = new MailDeliveryService(sender, LOCAL_PROPERTIES, List.of());

        MimeMessage message = service.buildMessage(SAMPLE_MAIL);

        assertThat(message.getHeader("Auto-Submitted", null)).isEqualTo("auto-generated");
        assertThat(message.getSubject()).isEqualTo("Your Infracture password was changed");
        assertThat(message.getFrom())
                .containsExactly(new InternetAddress("no-reply@infracture.local", "Infracture", "UTF-8"));
        assertThat(message.getRecipients(MimeMessage.RecipientType.TO))
                .containsExactly(new InternetAddress("secret.alice@example.com"));
        assertThat(message.getMessageID()).isNotBlank();
        assertThat(message.getContentType()).startsWith("multipart/alternative");

        Multipart multipart = (Multipart) message.getContent();
        assertThat(multipart.getCount()).isEqualTo(2);
        assertThat(multipart.getBodyPart(0).getContentType()).contains("text/plain").contains("UTF-8");
        assertThat(multipart.getBodyPart(0).getContent()).isEqualTo(SAMPLE_MAIL.textBody());
        assertThat(multipart.getBodyPart(1).getContentType()).contains("text/html").contains("UTF-8");
        assertThat(multipart.getBodyPart(1).getContent()).isEqualTo(SAMPLE_MAIL.htmlBody());
        service.shutdown();
    }

    @Test
    void retriesTransientFailurePreservingMessageIdAndStopsOnceDelivered() throws Exception {
        JavaMailSender sender = mock(JavaMailSender.class);
        when(sender.createMimeMessage()).thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));
        List<String> seenMessageIds = new ArrayList<>();
        AtomicInteger calls = new AtomicInteger();

        doAnswer(invocation -> {
            MimeMessage mime = invocation.getArgument(0);
            seenMessageIds.add(mime.getMessageID());
            if (calls.incrementAndGet() == 1) {
                throw new MailSendException("failed", new ConnectException("Connection refused"));
            }
            return null;
        }).when(sender).send(any(MimeMessage.class));

        MailDeliveryService service = new MailDeliveryService(
                sender, LOCAL_PROPERTIES, List.of(Duration.ofMillis(10), Duration.ofMillis(10)));

        service.deliverWithRetries(SAMPLE_MAIL);

        verify(sender, times(2)).send(any(MimeMessage.class));
        assertThat(seenMessageIds).hasSize(2);
        assertThat(seenMessageIds.get(0)).isEqualTo(seenMessageIds.get(1));
        assertLogsNeverLeakSecrets();
        service.shutdown();
    }

    @Test
    void retriesStructured4xxAndEofInMessageExceptionsWithoutLeakingRecipientAddress() throws Exception {
        JavaMailSender sender = mock(JavaMailSender.class);
        when(sender.createMimeMessage()).thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));

        SMTPSendFailedException temp450 = new SMTPSendFailedException(
                "DATA", 450, "450 mailbox busy for <secret.alice@example.com>", null, null, null, null);
        SendFailedException wrapper = new SendFailedException(
                "Invalid Addresses <secret.alice@example.com>", temp450,
                new Address[0], new Address[] { new InternetAddress("secret.alice@example.com") }, new Address[0]);
        // JavaMailSenderImpl throws MailSendException via failedMessages map without setting a direct cause.
        MailSendException springException = new MailSendException(Map.of(new Object(), wrapper));

        doThrow(springException).when(sender).send(any(MimeMessage.class));
        MailDeliveryService service = new MailDeliveryService(
                sender, LOCAL_PROPERTIES, List.of(Duration.ofMillis(5), Duration.ofMillis(5)));

        service.deliverWithRetries(SAMPLE_MAIL);

        verify(sender, times(3)).send(any(MimeMessage.class));
        assertThat(allLoggedText()).contains("SMTP 450").contains("s***@e***.com");
        assertLogsNeverLeakSecrets();
        service.shutdown();
    }

    @Test
    void doesNotMisreadSmtpPortNumbersAsReplyCodesAndRetriesHandshakeEof() {
        JavaMailSender sender = mock(JavaMailSender.class);
        when(sender.createMimeMessage()).thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));
        MessagingException port587Timeout = new MessagingException(
                "Could not connect to SMTP host: 127.0.0.1, port: 587",
                new SocketTimeoutException("Read timed out"));
        doThrow(new MailSendException(Map.of(new Object(), port587Timeout)))
                .when(sender).send(any(MimeMessage.class));

        MailDeliveryService service = new MailDeliveryService(
                sender, LOCAL_PROPERTIES, List.of(Duration.ofMillis(5), Duration.ofMillis(5)));
        service.deliverWithRetries(SAMPLE_MAIL);

        verify(sender, times(3)).send(any(MimeMessage.class));
        assertThat(allLoggedText())
                .contains("SocketTimeoutException")
                .doesNotContain("SMTP 587");
        service.shutdown();

        logAppender.list.clear();
        JavaMailSender tlsEofSender = mock(JavaMailSender.class);
        when(tlsEofSender.createMimeMessage())
                .thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));
        SSLHandshakeException handshakeEof = new SSLHandshakeException("Remote host terminated the handshake");
        handshakeEof.initCause(new EOFException("SSL peer shut down incorrectly"));
        doThrow(new MailSendException("TLS drop", handshakeEof))
                .when(tlsEofSender).send(any(MimeMessage.class));

        MailDeliveryService tlsEofService = new MailDeliveryService(
                tlsEofSender, LOCAL_PROPERTIES, List.of(Duration.ofMillis(5), Duration.ofMillis(5)));
        tlsEofService.deliverWithRetries(SAMPLE_MAIL);

        verify(tlsEofSender, times(3)).send(any(MimeMessage.class));
        assertThat(allLoggedText()).contains("TLS EOF (SSLHandshakeException)");
        assertLogsNeverLeakSecrets();
        tlsEofService.shutdown();
    }

    @Test
    void doesNotRetryPermanentErrors5xxAuthParseSslOrMissingStarttls() {
        List<Exception> permanentErrors = List.of(
                new MailSendException(Map.of(new Object(),
                        new SMTPSendFailedException("RCPT", 550, "550 User unknown <secret.alice@example.com>",
                                null, null, null, null))),
                new MailAuthenticationException("535 Authentication failed for secret.alice@example.com"),
                new MailParseException("Bad address secret.alice@example.com"),
                new MailSendException("TLS failed", new SSLHandshakeException("PKIX path building failed")),
                new MailSendException(Map.of(new Object(),
                        new MessagingException("STARTTLS is required but host does not support STARTTLS"))));

        for (Exception failure : permanentErrors) {
            JavaMailSender sender = mock(JavaMailSender.class);
            when(sender.createMimeMessage()).thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));
            doThrow(failure).when(sender).send(any(MimeMessage.class));
            MailDeliveryService service = new MailDeliveryService(
                    sender, LOCAL_PROPERTIES, List.of(Duration.ofMillis(5), Duration.ofMillis(5)));

            service.deliverWithRetries(SAMPLE_MAIL);

            verify(sender, times(1)).send(any(MimeMessage.class));
            service.shutdown();
        }
        assertLogsNeverLeakSecrets();
    }

    @Test
    void retriesGreeting421AndImmediateEofButNotGreeting554AgainstRealSocket() throws Exception {
        assertThat(runAgainstRawSmtpResponder("421 Service temporarily unavailable\r\n")).isEqualTo(3);
        assertThat(runAgainstRawSmtpResponder(null)).isEqualTo(3);
        assertThat(runAgainstRawSmtpResponder("554 Transaction failed\r\n")).isEqualTo(1);
        assertLogsNeverLeakSecrets();
    }

    @Test
    void stopsRetryingImmediatelyWhenShutdownInterruptsSleep() throws Exception {
        JavaMailSender sender = mock(JavaMailSender.class);
        when(sender.createMimeMessage()).thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));
        CountDownLatch firstAttempt = new CountDownLatch(1);
        doAnswer(inv -> {
            firstAttempt.countDown();
            throw new MailSendException("down", new ConnectException("Connection refused"));
        }).when(sender).send(any(MimeMessage.class));

        MailDeliveryService service = new MailDeliveryService(
                sender, LOCAL_PROPERTIES, List.of(Duration.ofSeconds(30), Duration.ofSeconds(30)));

        service.onMailQueued(SAMPLE_MAIL);
        assertThat(firstAttempt.await(5, TimeUnit.SECONDS)).isTrue();
        service.shutdown();

        // Wait briefly for the interrupted virtual thread to log its exit.
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
        while (System.nanoTime() < deadline && !allLoggedText().contains("interrupted")) {
            Thread.sleep(10);
        }

        verify(sender, times(1)).send(any(MimeMessage.class));
        assertThat(allLoggedText()).contains("interrupted");
        assertLogsNeverLeakSecrets();
    }

    @Test
    void masksEdgeCaseEmailAddressesSafely() {
        assertThat(MailLogSanitizer.maskAddress("alice@example.com")).isEqualTo("a***@e***.com");
        assertThat(MailLogSanitizer.maskAddress("a@b.co")).isEqualTo("*@*.co");
        assertThat(MailLogSanitizer.maskAddress("admin@localhost")).isEqualTo("a***@l***");
        assertThat(MailLogSanitizer.maskAddress("not-an-email")).isEqualTo("***");
        assertThat(MailLogSanitizer.maskAddress(null)).isEqualTo("***");
    }

    private int runAgainstRawSmtpResponder(String greetingOrNullForImmediateClose) throws Exception {
        AtomicInteger connections = new AtomicInteger();
        try (ServerSocket server = new ServerSocket(0, 10, InetAddress.getLoopbackAddress())) {
            Thread acceptor = Thread.ofVirtual().start(() -> {
                while (!server.isClosed()) {
                    try (Socket client = server.accept()) {
                        connections.incrementAndGet();
                        if (greetingOrNullForImmediateClose != null) {
                            OutputStream out = client.getOutputStream();
                            out.write(greetingOrNullForImmediateClose.getBytes(StandardCharsets.US_ASCII));
                            out.flush();
                        }
                    } catch (IOException ignored) {
                        // Socket closed at end of test.
                    }
                }
            });

            MailProperties properties = new MailProperties(
                    "127.0.0.1", server.getLocalPort(), MailEncryption.NONE, "", "",
                    "no-reply@infracture.local", "Infracture");
            JavaMailSenderImpl sender = (JavaMailSenderImpl) new MailConfiguration().javaMailSender(properties);
            MailDeliveryService service = new MailDeliveryService(
                    sender, properties, List.of(Duration.ofMillis(10), Duration.ofMillis(10)));

            service.deliverWithRetries(SAMPLE_MAIL);
            service.shutdown();
            server.close();
            acceptor.join(1_000);
        }
        return connections.get();
    }

    private String allLoggedText() {
        return logAppender.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .reduce("", (left, right) -> left + "\n" + right);
    }

    private void assertLogsNeverLeakSecrets() {
        String logs = allLoggedText();
        assertThat(logs)
                .doesNotContain("secret.alice@example.com")
                .doesNotContain("SUPER_SECRET_BODY_MARKER")
                .doesNotContain("User unknown")
                .doesNotContain("mailbox busy");
    }
}
