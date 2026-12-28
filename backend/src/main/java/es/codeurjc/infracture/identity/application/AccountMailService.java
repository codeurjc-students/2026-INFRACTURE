package es.codeurjc.infracture.identity.application;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.mail.application.MailLayout;
import es.codeurjc.infracture.mail.application.MailLayout.DetailRow;
import es.codeurjc.infracture.mail.application.MailLayout.EmailContent;
import es.codeurjc.infracture.mail.application.MailLayout.RenderedEmail;
import es.codeurjc.infracture.mail.application.OutgoingMail;
import java.time.Clock;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.List;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;

@Service
public class AccountMailService {

    static final String PASSWORD_CHANGED_KIND = "password_changed";
    static final String PASSWORD_CHANGED_SUBJECT = "Your Infracture password was changed";
    static final String EMAIL_VERIFICATION_KIND = "email_verification";
    static final String EMAIL_VERIFICATION_SUBJECT = "Verify your Infracture email address";
    private static final DateTimeFormatter UTC_FORMAT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss 'UTC'")
            .withZone(ZoneOffset.UTC);

    private final ApplicationEventPublisher eventPublisher;
    private final Clock clock;

    public AccountMailService(ApplicationEventPublisher eventPublisher, Clock clock) {
        this.eventPublisher = eventPublisher;
        this.clock = clock;
    }

    public void queuePasswordChangedNotice(User user) {
        String changedAt = UTC_FORMAT.format(clock.instant());
        EmailContent content = new EmailContent(
                "Security notice",
                "Your password was changed",
                "Hi " + user.getDisplayName() + ",",
                List.of(
                        "The password for your Infracture account was just changed.",
                        "For your security, every other active session on your account has been signed out. Only the session that made this change stays signed in."),
                List.of(
                        new DetailRow("Account", "@" + user.getUsername()),
                        new DetailRow("Changed", changedAt),
                        new DetailRow("Other sessions", "Signed out")),
                "If you did not make this change, contact your Infracture administrator immediately to lock and recover your account.");

        RenderedEmail rendered = MailLayout.render(content);
        eventPublisher.publishEvent(new OutgoingMail(
                PASSWORD_CHANGED_KIND,
                user.getId(),
                user.getEmail(),
                PASSWORD_CHANGED_SUBJECT,
                rendered.textBody(),
                rendered.htmlBody()));
    }

    public void queueEmailVerificationCode(User user, String rawCode) {
        EmailContent content = new EmailContent(
                "Email verification",
                "Verify your email address",
                "Hi " + user.getDisplayName() + ",",
                List.of(
                        "Enter the 6-digit code below in Infracture to verify your email address.",
                        "This code expires in 10 minutes and can be used once."),
                List.of(
                        new DetailRow("Account", "@" + user.getUsername()),
                        new DetailRow("Verification code", rawCode),
                        new DetailRow("Expires in", "10 minutes")),
                "If you did not create an Infracture account or request this code, you can ignore this email.");

        RenderedEmail rendered = MailLayout.render(content);
        eventPublisher.publishEvent(new OutgoingMail(
                EMAIL_VERIFICATION_KIND,
                user.getId(),
                user.getEmail(),
                EMAIL_VERIFICATION_SUBJECT,
                rendered.textBody(),
                rendered.htmlBody()));
    }
}
