package es.codeurjc.infracture.identity.application;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.mail.application.MailLayout;
import es.codeurjc.infracture.mail.application.MailLayout.CodeBlock;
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
    static final String EMAIL_CHANGE_CODE_KIND = "email_change_code";
    static final String EMAIL_CHANGE_CODE_SUBJECT = "Confirm your new Infracture email address";
    static final String EMAIL_CHANGED_KIND = "email_changed";
    static final String EMAIL_CHANGED_SUBJECT = "Your Infracture email address was changed";
    static final String PASSWORD_RECOVERY_CODE_KIND = "password_recovery_code";
    static final String PASSWORD_RECOVERY_CODE_SUBJECT = "Reset your Infracture password";
    static final String PASSWORD_RECOVERED_KIND = "password_recovered";
    static final String PASSWORD_RECOVERED_SUBJECT = "Your Infracture password was reset";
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
                "Hi " + user.getDisplayName() + " (@" + user.getUsername() + "),",
                List.of("Enter this 6-digit code in Infracture to verify your email address."),
                new CodeBlock("Verification code", rawCode,
                        "This code expires in 10 minutes and can only be used once."),
                List.of(),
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

    public void queueEmailChangeCode(User user, String targetEmail, String rawCode) {
        EmailContent content = new EmailContent(
                "Email change",
                "Confirm your new email address",
                "Hi " + user.getDisplayName() + " (@" + user.getUsername() + "),",
                List.of(
                        "Enter this 6-digit code in Infracture to replace your current email address with this one.",
                        "Your current email address stays active until you confirm this change."),
                new CodeBlock("Confirmation code", rawCode,
                        "This code expires in 10 minutes and can only be used once."),
                List.of(),
                "If you did not request this email change, you can ignore this email and your account will not change.");

        RenderedEmail rendered = MailLayout.render(content);
        eventPublisher.publishEvent(new OutgoingMail(
                EMAIL_CHANGE_CODE_KIND,
                user.getId(),
                targetEmail,
                EMAIL_CHANGE_CODE_SUBJECT,
                rendered.textBody(),
                rendered.htmlBody()));
    }

    public void queueEmailChangedNotice(User user, String previousEmail) {
        String changedAt = UTC_FORMAT.format(clock.instant());
        EmailContent content = new EmailContent(
                "Security notice",
                "Your email address was changed",
                "Hi " + user.getDisplayName() + ",",
                List.of(
                        "The email address for your Infracture account was just changed.",
                        "For your security, every other active session on your account has been signed out. Only the session that confirmed this change stays signed in."),
                List.of(
                        new DetailRow("Account", "@" + user.getUsername()),
                        new DetailRow("New email", MailLayout.maskAddress(user.getEmail())),
                        new DetailRow("Changed", changedAt),
                        new DetailRow("Other sessions", "Signed out")),
                "If you did not make this change, contact your Infracture administrator immediately to lock and recover your account.");

        RenderedEmail rendered = MailLayout.render(content);
        eventPublisher.publishEvent(new OutgoingMail(
                EMAIL_CHANGED_KIND,
                user.getId(),
                previousEmail,
                EMAIL_CHANGED_SUBJECT,
                rendered.textBody(),
                rendered.htmlBody()));
    }

    public void queuePasswordRecoveryCode(User user, String rawCode) {
        EmailContent content = new EmailContent(
                "Password recovery",
                "Reset your password",
                "Hi " + user.getDisplayName() + " (@" + user.getUsername() + "),",
                List.of("Enter this 6-digit code in Infracture to set a new password."),
                new CodeBlock("Recovery code", rawCode,
                        "This code expires in 10 minutes and can only be used once."),
                List.of(),
                "If you did not request a password reset, you can ignore this email and your password will not change.");

        RenderedEmail rendered = MailLayout.render(content);
        eventPublisher.publishEvent(new OutgoingMail(
                PASSWORD_RECOVERY_CODE_KIND,
                user.getId(),
                user.getEmail(),
                PASSWORD_RECOVERY_CODE_SUBJECT,
                rendered.textBody(),
                rendered.htmlBody()));
    }

    public void queuePasswordRecoveredNotice(User user) {
        String resetAt = UTC_FORMAT.format(clock.instant());
        EmailContent content = new EmailContent(
                "Security notice",
                "Your password was reset",
                "Hi " + user.getDisplayName() + ",",
                List.of(
                        "The password for your Infracture account was just reset using a recovery code.",
                        "For your security, all active sessions on your account have been signed out."),
                List.of(
                        new DetailRow("Account", "@" + user.getUsername()),
                        new DetailRow("Reset", resetAt),
                        new DetailRow("Active sessions", "All signed out")),
                "If you did not make this change, contact your Infracture administrator immediately to lock and recover your account.");

        RenderedEmail rendered = MailLayout.render(content);
        eventPublisher.publishEvent(new OutgoingMail(
                PASSWORD_RECOVERED_KIND,
                user.getId(),
                user.getEmail(),
                PASSWORD_RECOVERED_SUBJECT,
                rendered.textBody(),
                rendered.htmlBody()));
    }
}
