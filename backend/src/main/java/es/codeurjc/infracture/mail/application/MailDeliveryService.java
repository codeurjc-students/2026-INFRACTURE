package es.codeurjc.infracture.mail.application;

import es.codeurjc.infracture.mail.application.MailLogSanitizer.FailureClassification;
import jakarta.annotation.PreDestroy;
import jakarta.mail.Message;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeBodyPart;
import jakarta.mail.internet.MimeMessage;
import jakarta.mail.internet.MimeMultipart;
import java.io.UnsupportedEncodingException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

@Service
public class MailDeliveryService {

    private static final Logger log = LoggerFactory.getLogger(MailDeliveryService.class);
    static final List<Duration> DEFAULT_RETRY_DELAYS = List.of(Duration.ofSeconds(5), Duration.ofSeconds(15));

    private final JavaMailSender mailSender;
    private final MailProperties properties;
    private final List<Duration> retryDelays;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    @Autowired
    public MailDeliveryService(JavaMailSender mailSender, MailProperties properties) {
        this(mailSender, properties, DEFAULT_RETRY_DELAYS);
    }

    MailDeliveryService(JavaMailSender mailSender, MailProperties properties, List<Duration> retryDelays) {
        this.mailSender = mailSender;
        this.properties = properties;
        this.retryDelays = List.copyOf(retryDelays);
    }

    // Fires only after the surrounding transaction commits, and still executes if a caller has no transaction.
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
    public void onMailQueued(OutgoingMail mail) {
        try {
            executor.execute(() -> deliverWithRetries(mail));
        } catch (RejectedExecutionException exception) {
            log.warn("Mail not dispatched (executor shutting down) kind={} userId={} recipient={}",
                    mail.kind(), mail.userId(), MailLogSanitizer.maskAddress(mail.to()));
        }
    }

    void deliverWithRetries(OutgoingMail mail) {
        String maskedRecipient = MailLogSanitizer.maskAddress(mail.to());
        MimeMessage message;
        try {
            message = buildMessage(mail);
        } catch (Exception exception) {
            FailureClassification classification = MailLogSanitizer.classifyFailure(exception);
            log.warn("Mail not sent (build failed) kind={} userId={} recipient={} cause={}",
                    mail.kind(), mail.userId(), maskedRecipient, classification.summary());
            return;
        }

        int totalAttempts = retryDelays.size() + 1;
        for (int attempt = 1; attempt <= totalAttempts; attempt++) {
            try {
                mailSender.send(message);
                log.info("Mail sent kind={} userId={} recipient={} attempt={}/{}",
                        mail.kind(), mail.userId(), maskedRecipient, attempt, totalAttempts);
                return;
            } catch (Exception exception) {
                if (Thread.currentThread().isInterrupted()) {
                    log.warn("Mail not delivered (interrupted) kind={} userId={} recipient={} attempt={}/{}",
                            mail.kind(), mail.userId(), maskedRecipient, attempt, totalAttempts);
                    return;
                }
                FailureClassification classification = MailLogSanitizer.classifyFailure(exception);
                boolean willRetry = classification.retryable() && attempt < totalAttempts;
                if (willRetry) {
                    Duration delay = retryDelays.get(attempt - 1);
                    log.warn(
                            "Mail attempt failed, retrying kind={} userId={} recipient={} attempt={}/{} delayMs={} cause={}",
                            mail.kind(), mail.userId(), maskedRecipient, attempt, totalAttempts, delay.toMillis(),
                            classification.summary());
                    if (!sleepBeforeRetry(delay)) {
                        log.warn("Mail not delivered (interrupted) kind={} userId={} recipient={} attempt={}/{}",
                                mail.kind(), mail.userId(), maskedRecipient, attempt, totalAttempts);
                        return;
                    }
                } else {
                    log.warn("Mail not delivered kind={} userId={} recipient={} attempt={}/{} retryable={} cause={}",
                            mail.kind(), mail.userId(), maskedRecipient, attempt, totalAttempts,
                            classification.retryable(), classification.summary());
                    return;
                }
            }
        }
    }

    MimeMessage buildMessage(OutgoingMail mail) throws MessagingException, UnsupportedEncodingException {
        MimeMessage message = mailSender.createMimeMessage();
        message.setFrom(new InternetAddress(properties.from(), properties.fromName(), StandardCharsets.UTF_8.name()));
        message.setRecipient(Message.RecipientType.TO, new InternetAddress(mail.to(), true));
        message.setSubject(mail.subject(), StandardCharsets.UTF_8.name());
        message.setHeader("Auto-Submitted", "auto-generated");

        MimeMultipart alternative = new MimeMultipart("alternative");

        MimeBodyPart textPart = new MimeBodyPart();
        textPart.setText(mail.textBody(), StandardCharsets.UTF_8.name(), "plain");
        alternative.addBodyPart(textPart);

        MimeBodyPart htmlPart = new MimeBodyPart();
        htmlPart.setText(mail.htmlBody(), StandardCharsets.UTF_8.name(), "html");
        alternative.addBodyPart(htmlPart);

        message.setContent(alternative);
        message.saveChanges();
        return message;
    }

    private boolean sleepBeforeRetry(Duration delay) {
        try {
            Thread.sleep(delay);
            return true;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    @PreDestroy
    void shutdown() {
        executor.shutdownNow();
    }
}
