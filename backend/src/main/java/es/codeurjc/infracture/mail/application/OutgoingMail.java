package es.codeurjc.infracture.mail.application;

public record OutgoingMail(
        String kind,
        Long userId,
        String to,
        String subject,
        String textBody,
        String htmlBody) {

    public OutgoingMail {
        kind = requireNonBlank(kind, "kind");
        to = requireHeaderSafe(to, "to");
        subject = requireHeaderSafe(subject, "subject");
        textBody = requireNonBlank(textBody, "textBody");
        htmlBody = requireNonBlank(htmlBody, "htmlBody");
    }

    @Override
    public String toString() {
        return "OutgoingMail[kind=" + kind + ", userId=" + userId + "]";
    }

    private static String requireNonBlank(String value, String field) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("Mail " + field + " must not be blank");
        }
        return value;
    }

    private static String requireHeaderSafe(String value, String field) {
        String checked = requireNonBlank(value, field).trim();
        if (MailProperties.containsLineBreak(checked)) {
            throw new IllegalArgumentException("Mail " + field + " must not contain line breaks");
        }
        return checked;
    }
}
