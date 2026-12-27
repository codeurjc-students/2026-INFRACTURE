package es.codeurjc.infracture.mail.application;

import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "infracture.mail")
public record MailProperties(
        String host,
        int port,
        MailEncryption encryption,
        String username,
        String password,
        String from,
        String fromName) {

    public MailProperties {
        host = requireSafeNonBlank(host, "infracture.mail.host");
        if (port < 1 || port > 65535) {
            throw new IllegalArgumentException("infracture.mail.port must be between 1 and 65535");
        }
        if (encryption == null) {
            throw new IllegalArgumentException("infracture.mail.encryption must be one of none, starttls, tls");
        }
        username = normalizeOptional(username);
        password = password == null ? "" : password;
        boolean hasUser = !username.isEmpty();
        boolean hasPass = !password.isEmpty();
        if (hasUser != hasPass) {
            throw new IllegalArgumentException(
                    "infracture.mail.username and infracture.mail.password must both be set or both empty");
        }
        if (hasUser && encryption == MailEncryption.NONE) {
            throw new IllegalArgumentException(
                    "SMTP credentials require encryption (starttls or tls); refusing plaintext authentication");
        }
        from = validateSingleAddress(from);
        fromName = requireSafeNonBlank(fromName, "infracture.mail.from-name");
    }

    public boolean hasCredentials() {
        return !username.isEmpty();
    }

    private static String normalizeOptional(String value) {
        return value == null ? "" : value.trim();
    }

    private static String requireSafeNonBlank(String value, String name) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(name + " must not be blank");
        }
        if (containsLineBreak(value)) {
            throw new IllegalArgumentException(name + " must not contain line breaks");
        }
        return value.trim();
    }

    private static String validateSingleAddress(String value) {
        String cleaned = requireSafeNonBlank(value, "infracture.mail.from");
        try {
            InternetAddress[] parsed = InternetAddress.parse(cleaned, true);
            if (parsed.length != 1) {
                throw new IllegalArgumentException("infracture.mail.from must contain a single email address");
            }
            parsed[0].validate();
            return parsed[0].getAddress();
        } catch (AddressException exception) {
            throw new IllegalArgumentException("infracture.mail.from must be a valid email address", exception);
        }
    }

    static boolean containsLineBreak(String value) {
        return value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0;
    }

    @Override
    public String toString() {
        return "MailProperties[host=" + host + ", port=" + port + ", encryption=" + encryption
                + ", authenticated=" + hasCredentials() + ", from=" + MailLogSanitizer.maskAddress(from) + "]";
    }
}
