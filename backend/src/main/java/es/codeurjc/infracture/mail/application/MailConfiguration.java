package es.codeurjc.infracture.mail.application;

import java.nio.charset.StandardCharsets;
import java.util.Properties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(MailProperties.class)
class MailConfiguration {

    static final int CONNECT_TIMEOUT_MS = 5_000;
    static final int IO_TIMEOUT_MS = 30_000;

    // Building the sender opens no socket, so the backend starts even when the SMTP server is unreachable.
    @Bean
    JavaMailSender javaMailSender(MailProperties properties) {
        JavaMailSenderImpl sender = new JavaMailSenderImpl();
        sender.setHost(properties.host());
        sender.setPort(properties.port());
        sender.setDefaultEncoding(StandardCharsets.UTF_8.name());
        if (properties.hasCredentials()) {
            sender.setUsername(properties.username());
            sender.setPassword(properties.password());
        }

        Properties javaMail = sender.getJavaMailProperties();
        javaMail.put("mail.transport.protocol", "smtp");
        javaMail.put("mail.smtp.connectiontimeout", Integer.toString(CONNECT_TIMEOUT_MS));
        javaMail.put("mail.smtp.timeout", Integer.toString(IO_TIMEOUT_MS));
        javaMail.put("mail.smtp.writetimeout", Integer.toString(IO_TIMEOUT_MS));
        javaMail.put("mail.smtp.auth", Boolean.toString(properties.hasCredentials()));

        switch (properties.encryption()) {
            case NONE -> {
                javaMail.put("mail.smtp.starttls.enable", "false");
                javaMail.put("mail.smtp.ssl.enable", "false");
            }
            case STARTTLS -> {
                javaMail.put("mail.smtp.starttls.enable", "true");
                javaMail.put("mail.smtp.starttls.required", "true");
                javaMail.put("mail.smtp.ssl.enable", "false");
                javaMail.put("mail.smtp.ssl.checkserveridentity", "true");
            }
            case TLS -> {
                javaMail.put("mail.smtp.starttls.enable", "false");
                javaMail.put("mail.smtp.ssl.enable", "true");
                javaMail.put("mail.smtp.ssl.checkserveridentity", "true");
            }
        }

        return sender;
    }
}
