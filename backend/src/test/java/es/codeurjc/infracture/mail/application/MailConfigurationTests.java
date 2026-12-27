package es.codeurjc.infracture.mail.application;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Properties;
import org.junit.jupiter.api.Test;
import org.springframework.mail.javamail.JavaMailSenderImpl;

class MailConfigurationTests {

    private final MailConfiguration configuration = new MailConfiguration();

    @Test
    void configuresPlainLocalSmtpWithBoundedTimeoutsAndNoAuth() {
        MailProperties properties = new MailProperties(
                "platform-mail", 1025, MailEncryption.NONE, "", "", "no-reply@infracture.local", "Infracture");

        JavaMailSenderImpl sender = (JavaMailSenderImpl) configuration.javaMailSender(properties);
        Properties mailProps = sender.getJavaMailProperties();

        assertThat(sender.getHost()).isEqualTo("platform-mail");
        assertThat(sender.getPort()).isEqualTo(1025);
        assertThat(sender.getUsername()).isNull();
        assertThat(sender.getPassword()).isNull();
        assertThat(mailProps.getProperty("mail.smtp.connectiontimeout")).isEqualTo("5000");
        assertThat(mailProps.getProperty("mail.smtp.timeout")).isEqualTo("30000");
        assertThat(mailProps.getProperty("mail.smtp.writetimeout")).isEqualTo("30000");
        assertThat(mailProps.getProperty("mail.smtp.auth")).isEqualTo("false");
        assertThat(mailProps.getProperty("mail.smtp.starttls.enable")).isEqualTo("false");
        assertThat(mailProps.getProperty("mail.smtp.ssl.enable")).isEqualTo("false");
    }

    @Test
    void configuresStrictStarttlsWithCredentialsAndIdentityVerification() {
        MailProperties properties = new MailProperties(
                "smtp.example.com", 587, MailEncryption.STARTTLS, "mailer", "secret",
                "alerts@example.com", "Infracture");

        JavaMailSenderImpl sender = (JavaMailSenderImpl) configuration.javaMailSender(properties);
        Properties mailProps = sender.getJavaMailProperties();

        assertThat(sender.getUsername()).isEqualTo("mailer");
        assertThat(sender.getPassword()).isEqualTo("secret");
        assertThat(mailProps.getProperty("mail.smtp.auth")).isEqualTo("true");
        assertThat(mailProps.getProperty("mail.smtp.starttls.enable")).isEqualTo("true");
        assertThat(mailProps.getProperty("mail.smtp.starttls.required")).isEqualTo("true");
        assertThat(mailProps.getProperty("mail.smtp.ssl.enable")).isEqualTo("false");
        assertThat(mailProps.getProperty("mail.smtp.ssl.checkserveridentity")).isEqualTo("true");
    }

    @Test
    void configuresImplicitTlsWithIdentityVerification() {
        MailProperties properties = new MailProperties(
                "smtp.example.com", 465, MailEncryption.TLS, "mailer", "secret",
                "alerts@example.com", "Infracture");

        JavaMailSenderImpl sender = (JavaMailSenderImpl) configuration.javaMailSender(properties);
        Properties mailProps = sender.getJavaMailProperties();

        assertThat(mailProps.getProperty("mail.smtp.auth")).isEqualTo("true");
        assertThat(mailProps.getProperty("mail.smtp.starttls.enable")).isEqualTo("false");
        assertThat(mailProps.getProperty("mail.smtp.ssl.enable")).isEqualTo("true");
        assertThat(mailProps.getProperty("mail.smtp.ssl.checkserveridentity")).isEqualTo("true");
    }
}
