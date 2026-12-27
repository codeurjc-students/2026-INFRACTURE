package es.codeurjc.infracture.mail.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class MailPropertiesTests {

    @Test
    void acceptsLocalUnauthenticatedConfigurationAndMasksToString() {
        MailProperties properties = new MailProperties(
                " platform-mail ", 1025, MailEncryption.NONE, "", "", " no-reply@infracture.local ", " Infracture ");

        assertThat(properties.host()).isEqualTo("platform-mail");
        assertThat(properties.port()).isEqualTo(1025);
        assertThat(properties.encryption()).isEqualTo(MailEncryption.NONE);
        assertThat(properties.hasCredentials()).isFalse();
        assertThat(properties.from()).isEqualTo("no-reply@infracture.local");
        assertThat(properties.fromName()).isEqualTo("Infracture");
        assertThat(properties.toString())
                .doesNotContain("no-reply@infracture.local")
                .contains("n***@i***.local");
    }

    @Test
    void acceptsEncryptedAuthenticatedConfigurationWithoutLeakingPassword() {
        MailProperties properties = new MailProperties(
                "smtp.example.com", 587, MailEncryption.STARTTLS, "mailer", "super-secret-smtp-pass",
                "alerts@example.com", "Infracture");

        assertThat(properties.hasCredentials()).isTrue();
        assertThat(properties.password()).isEqualTo("super-secret-smtp-pass");
        assertThat(properties.toString())
                .doesNotContain("super-secret-smtp-pass")
                .doesNotContain("alerts@example.com");
    }

    @ParameterizedTest
    @ValueSource(ints = { 0, -1, 65536 })
    void rejectsOutOfRangePorts(int port) {
        assertThatThrownBy(() -> new MailProperties(
                "localhost", port, MailEncryption.NONE, "", "", "no-reply@infracture.local", "Infracture"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("port");
    }

    @Test
    void rejectsBlankHostNullEncryptionAndLineBreaks() {
        assertThatThrownBy(() -> new MailProperties(
                "   ", 1025, MailEncryption.NONE, "", "", "no-reply@infracture.local", "Infracture"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("host");

        assertThatThrownBy(() -> new MailProperties(
                "localhost", 1025, null, "", "", "no-reply@infracture.local", "Infracture"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("encryption");

        assertThatThrownBy(() -> new MailProperties(
                "localhost", 1025, MailEncryption.NONE, "", "", "no-reply@infracture.local\r\nBcc: evil@test",
                "Infracture"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("line breaks");

        assertThatThrownBy(() -> new MailProperties(
                "localhost", 1025, MailEncryption.NONE, "", "", "no-reply@infracture.local", "Infracture\nInjected"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("line breaks");
    }

    @Test
    void rejectsHalfConfiguredCredentialsAndPlaintextAuthentication() {
        assertThatThrownBy(() -> new MailProperties(
                "smtp.example.com", 587, MailEncryption.STARTTLS, "user", "",
                "alerts@example.com", "Infracture"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("both be set or both empty");

        assertThatThrownBy(() -> new MailProperties(
                "smtp.example.com", 587, MailEncryption.STARTTLS, "", "secret",
                "alerts@example.com", "Infracture"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("both be set or both empty");

        assertThatThrownBy(() -> new MailProperties(
                "smtp.example.com", 587, MailEncryption.NONE, "user", "secret",
                "alerts@example.com", "Infracture"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("require encryption");
    }

    @Test
    void rejectsInvalidOrMultipleFromAddresses() {
        assertThatThrownBy(() -> new MailProperties(
                "localhost", 1025, MailEncryption.NONE, "", "", "not an email", "Infracture"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("valid email");

        assertThatThrownBy(() -> new MailProperties(
                "localhost", 1025, MailEncryption.NONE, "", "", "a@example.com, b@example.com", "Infracture"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("single email");
    }
}
