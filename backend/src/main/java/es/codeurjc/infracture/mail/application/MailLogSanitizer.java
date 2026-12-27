package es.codeurjc.infracture.mail.application;

import jakarta.mail.AuthenticationFailedException;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.AddressException;
import java.io.EOFException;
import java.io.IOException;
import java.lang.reflect.Method;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Queue;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.SSLException;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailParseException;
import org.springframework.mail.MailPreparationException;
import org.springframework.mail.MailSendException;

final class MailLogSanitizer {

    private static final Pattern SMTP_REPLY_CODE = Pattern.compile("(?:^|response:\\s+)([45]\\d{2})(?:[\\s-]|$)");

    private MailLogSanitizer() {
    }

    record FailureClassification(boolean retryable, String summary) {
    }

    static String maskAddress(String address) {
        if (address == null || address.isBlank()) {
            return "***";
        }
        String trimmed = address.trim();
        int at = trimmed.lastIndexOf('@');
        if (at <= 0 || at >= trimmed.length() - 1) {
            return "***";
        }
        String local = trimmed.substring(0, at);
        String domain = trimmed.substring(at + 1);
        return maskToken(local) + "@" + maskDomain(domain);
    }

    static FailureClassification classifyFailure(Throwable throwable) {
        if (throwable == null) {
            return new FailureClassification(false, "Unknown");
        }
        List<Throwable> chain = flatten(throwable);
        boolean hasEof = chain.stream().anyMatch(EOFException.class::isInstance);
        for (Throwable item : chain) {
            if (item instanceof MailAuthenticationException || item instanceof AuthenticationFailedException
                    || item instanceof MailParseException || item instanceof MailPreparationException
                    || item instanceof AddressException) {
                return new FailureClassification(false, item.getClass().getSimpleName());
            }
            if (item instanceof SSLException) {
                if (hasEof) {
                    return new FailureClassification(true, "TLS EOF (" + item.getClass().getSimpleName() + ")");
                }
                return new FailureClassification(false, item.getClass().getSimpleName());
            }
        }
        for (Throwable item : chain) {
            Integer returnCode = extractReturnCode(item);
            if (returnCode != null) {
                if (returnCode == -1) {
                    return new FailureClassification(true, "SMTP EOF (" + item.getClass().getSimpleName() + ")");
                }
                if (returnCode >= 500 && returnCode < 600) {
                    return new FailureClassification(false,
                            "SMTP " + returnCode + " (" + item.getClass().getSimpleName() + ")");
                }
                if (returnCode >= 400 && returnCode < 500) {
                    return new FailureClassification(true,
                            "SMTP " + returnCode + " (" + item.getClass().getSimpleName() + ")");
                }
            }
        }

        for (Throwable item : chain) {
            if (item instanceof MessagingException) {
                FailureClassification fromMessage = classifyMessagingMessage(item);
                if (fromMessage != null) {
                    return fromMessage;
                }
            }
        }

        for (Throwable item : chain) {
            if (item instanceof IOException) {
                return new FailureClassification(true, item.getClass().getSimpleName());
            }
        }

        Throwable leaf = chain.getLast();
        return new FailureClassification(false, leaf.getClass().getSimpleName());
    }

    private static FailureClassification classifyMessagingMessage(Throwable item) {
        String message = item.getMessage();
        if (message == null || message.isBlank()) {
            return null;
        }
        String lower = message.toLowerCase(Locale.ROOT);
        String type = item.getClass().getSimpleName();
        if (lower.contains("starttls is required") || lower.contains("does not support starttls")) {
            return new FailureClassification(false, "STARTTLS required (" + type + ")");
        }
        if (message.contains("[EOF]")) {
            return new FailureClassification(true, "SMTP EOF (" + type + ")");
        }
        Matcher matcher = SMTP_REPLY_CODE.matcher(message);
        if (matcher.find()) {
            int code = Integer.parseInt(matcher.group(1));
            if (code >= 500 && code < 600) {
                return new FailureClassification(false, "SMTP " + code + " (" + type + ")");
            }
            if (code >= 400 && code < 500) {
                return new FailureClassification(true, "SMTP " + code + " (" + type + ")");
            }
        }
        return null;
    }

    private static Integer extractReturnCode(Throwable item) {
        if (!(item instanceof MessagingException)) {
            return null;
        }
        try {
            Method method = item.getClass().getMethod("getReturnCode");
            if (method.getReturnType() == int.class || method.getReturnType() == Integer.class) {
                return (Integer) method.invoke(item);
            }
        } catch (ReflectiveOperationException ignored) {
        }
        return null;
    }

    private static List<Throwable> flatten(Throwable root) {
        List<Throwable> ordered = new ArrayList<>();
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        Queue<Throwable> queue = new ArrayDeque<>();
        enqueue(root, seen, queue);

        while (!queue.isEmpty()) {
            Throwable current = queue.poll();
            ordered.add(current);
            if (current instanceof MailSendException sendException) {
                for (Exception messageException : sendException.getMessageExceptions()) {
                    enqueue(messageException, seen, queue);
                }
                for (Exception failed : sendException.getFailedMessages().values()) {
                    enqueue(failed, seen, queue);
                }
            }
            if (current instanceof MessagingException messagingException) {
                enqueue(messagingException.getNextException(), seen, queue);
            }
            enqueue(current.getCause(), seen, queue);
            for (Throwable suppressed : current.getSuppressed()) {
                enqueue(suppressed, seen, queue);
            }
        }
        return ordered;
    }

    private static void enqueue(Throwable candidate, Set<Throwable> seen, Queue<Throwable> queue) {
        if (candidate != null && seen.add(candidate)) {
            queue.add(candidate);
        }
    }

    private static String maskDomain(String domain) {
        int dot = domain.lastIndexOf('.');
        if (dot > 0 && dot < domain.length() - 1) {
            return maskToken(domain.substring(0, dot)) + domain.substring(dot);
        }
        return maskToken(domain);
    }

    private static String maskToken(String token) {
        if (token.length() <= 1) {
            return "*";
        }
        return token.charAt(0) + "***";
    }
}
