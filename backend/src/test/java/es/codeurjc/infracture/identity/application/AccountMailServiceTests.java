package es.codeurjc.infracture.identity.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.mail.application.OutgoingMail;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;

class AccountMailServiceTests {

    @Test
    void buildsEnglishBrandedPasswordChangeNoticeWithoutSecretsAndEscapesHtml() {
        ApplicationEventPublisher publisher = mock(ApplicationEventPublisher.class);
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-27T14:05:09Z"), ZoneOffset.UTC);
        AccountMailService service = new AccountMailService(publisher, fixedClock);

        User user = new User("alice_42", "encoded-hash-secret", "alice@example.com", "Alice <script>alert(1)</script>",
                UserRole.USER);
        user.setId(7L);

        service.queuePasswordChangedNotice(user);

        ArgumentCaptor<OutgoingMail> captor = ArgumentCaptor.forClass(OutgoingMail.class);
        verify(publisher).publishEvent(captor.capture());
        OutgoingMail mail = captor.getValue();

        assertThat(mail.kind()).isEqualTo("password_changed");
        assertThat(mail.userId()).isEqualTo(7L);
        assertThat(mail.to()).isEqualTo("alice@example.com");
        assertThat(mail.subject()).isEqualTo("Your Infracture password was changed");

        assertThat(mail.textBody())
                .contains("INFRACTURE - Security notice")
                .contains("Your password was changed")
                .contains("@alice_42")
                .contains("2026-12-27 14:05:09 UTC")
                .contains("Signed out")
                .doesNotContain("encoded-hash-secret");

        assertThat(mail.htmlBody())
                .contains("<!DOCTYPE html>")
                .contains("#0F0F19")
                .contains("#181823")
                .contains("#252532")
                .contains("#5A2C97")
                .contains("#E01757")
                .contains("Infracture")
                .contains("Security notice")
                .contains("Alice &lt;script&gt;alert(1)&lt;/script&gt;")
                .doesNotContain("<script>")
                .contains("@alice_42")
                .contains("2026-12-27 14:05:09 UTC")
                .contains("contact your Infracture administrator immediately")
                .doesNotContain("update your password immediately")
                .contains("Please do not reply to this email.")
                .doesNotContain("not monitored")
                .doesNotContain("encoded-hash-secret");

        // Redacted toString protects logs if Spring logs the event.
        assertThat(mail.toString())
                .isEqualTo("OutgoingMail[kind=password_changed, userId=7]")
                .doesNotContain("alice@example.com")
                .doesNotContain("password was changed");
    }

    @Test
    void buildsEnglishBrandedEmailVerificationCodeMessageWithoutLeakingCodeInToString() {
        ApplicationEventPublisher publisher = mock(ApplicationEventPublisher.class);
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-27T14:05:09Z"), ZoneOffset.UTC);
        AccountMailService service = new AccountMailService(publisher, fixedClock);

        User user = new User("alice_42", "encoded-hash-secret", "alice@example.com", "Alice", UserRole.USER);
        user.setId(7L);

        service.queueEmailVerificationCode(user, "048291");

        ArgumentCaptor<OutgoingMail> captor = ArgumentCaptor.forClass(OutgoingMail.class);
        verify(publisher).publishEvent(captor.capture());
        OutgoingMail mail = captor.getValue();

        assertThat(mail.kind()).isEqualTo("email_verification");
        assertThat(mail.userId()).isEqualTo(7L);
        assertThat(mail.to()).isEqualTo("alice@example.com");
        assertThat(mail.subject()).isEqualTo("Verify your Infracture email address");
        assertThat(mail.textBody())
                .contains("INFRACTURE - Email verification")
                .contains("Verification code: 048291")
                .contains("10 minutes")
                .contains("@alice_42")
                .doesNotContain("encoded-hash-secret");
        assertThat(mail.htmlBody())
                .contains("<!DOCTYPE html>")
                .contains("Email verification")
                .contains("Hi Alice (@alice_42),")
                .contains("font-size:42px")
                .contains("<strong>048291</strong>")
                .contains("expires in 10 minutes")
                .doesNotContain("encoded-hash-secret");
        assertThat(mail.toString())
                .isEqualTo("OutgoingMail[kind=email_verification, userId=7]")
                .doesNotContain("048291")
                .doesNotContain("alice@example.com");
    }

    @Test
    void rejectsHeaderInjectionInOutgoingMail() {
        assertThatThrownBy(() -> new OutgoingMail(
                "password_changed", 7L, "alice@example.com\r\nBcc: evil@example.com",
                "Subject", "text", "<p>html</p>"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("line breaks");

        assertThatThrownBy(() -> new OutgoingMail(
                "password_changed", 7L, "alice@example.com",
                "Subject\nInjected: yes", "text", "<p>html</p>"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("line breaks");
    }
}
