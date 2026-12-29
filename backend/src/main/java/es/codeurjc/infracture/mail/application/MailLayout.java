package es.codeurjc.infracture.mail.application;

import java.util.List;
import org.springframework.web.util.HtmlUtils;

public final class MailLayout {

    private static final String DEFAULT_FOOTER =
            "This is an automated email from Infracture. Please do not reply to this email.";

    private static final String FONT_SANS =
            "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
    private static final String FONT_MONO =
            "ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono',monospace";

    private MailLayout() {
    }

    public record DetailRow(String label, String value) {
    }

    public record CodeBlock(String label, String code, String note) {
    }

    public record EmailContent(
            String category,
            String title,
            String greeting,
            List<String> paragraphs,
            CodeBlock codeBlock,
            List<DetailRow> details,
            String callout) {

        public EmailContent(
                String category,
                String title,
                String greeting,
                List<String> paragraphs,
                List<DetailRow> details,
                String callout) {
            this(category, title, greeting, paragraphs, null, details, callout);
        }
    }

    public record RenderedEmail(String textBody, String htmlBody) {
    }

    public static RenderedEmail render(EmailContent content) {
        return new RenderedEmail(renderText(content), renderHtml(content));
    }

    public static String maskAddress(String address) {
        return MailLogSanitizer.maskAddress(address);
    }

    private static String renderText(EmailContent content) {
        StringBuilder text = new StringBuilder();
        text.append("INFRACTURE - ").append(content.category()).append("\n");
        text.append(content.title()).append("\n\n");
        text.append(content.greeting()).append("\n\n");
        for (String paragraph : content.paragraphs()) {
            text.append(paragraph).append("\n\n");
        }
        if (content.codeBlock() != null) {
            text.append(content.codeBlock().label()).append(": ").append(content.codeBlock().code()).append("\n");
            if (content.codeBlock().note() != null && !content.codeBlock().note().isBlank()) {
                text.append(content.codeBlock().note()).append("\n");
            }
            text.append("\n");
        }
        if (!content.details().isEmpty()) {
            for (DetailRow detail : content.details()) {
                text.append(detail.label()).append(": ").append(detail.value()).append("\n");
            }
            text.append("\n");
        }
        if (content.callout() != null && !content.callout().isBlank()) {
            text.append(content.callout()).append("\n\n");
        }
        text.append("---\n").append(DEFAULT_FOOTER).append("\n");
        return text.toString();
    }

    private static String renderHtml(EmailContent content) {
        StringBuilder body = new StringBuilder();
        body.append("""
                <!DOCTYPE html>
                <html lang="en">
                <head>
                  <meta charset="UTF-8">
                  <meta name="viewport" content="width=device-width, initial-scale=1.0">
                  <title>""").append(escape(content.title()))
                .append("""
                </title>
                </head>
                <body bgcolor="#0F0F19">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0F0F19" style="background-color:#0F0F19;font-family:""")
                .append(FONT_SANS)
                .append("""
                ;color:#F3F3F7;">
                    <tr>
                      <td align="center" style="padding:36px 16px 40px 16px;">
                        <table role="presentation" width="540" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:540px;">
                          <tr>
                            <td style="padding:0 0 18px 0;">
                              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                                <tr>
                                  <td align="left" valign="middle" style="font-size:17px;line-height:22px;color:#F3F3F7;"><strong>Infracture</strong></td>
                                  <td align="right" valign="middle" style="font-size:12px;line-height:22px;color:#A6A7B0;font-family:""")
                .append(FONT_MONO).append("""
                ;">""").append(escape(content.category()))
                .append("""
                </td>
                                </tr>
                              </table>
                            </td>
                          </tr>
                          <tr>
                            <td style="padding:0;">
                              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                                <tr>
                                  <td width="20%" height="3" bgcolor="#252532" style="background-color:#252532;font-size:1px;line-height:3px;">&nbsp;</td>
                                  <td width="20%" height="3" bgcolor="#33285A" style="background-color:#33285A;font-size:1px;line-height:3px;">&nbsp;</td>
                                  <td width="20%" height="3" bgcolor="#5A2C97" style="background-color:#5A2C97;font-size:1px;line-height:3px;">&nbsp;</td>
                                  <td width="20%" height="3" bgcolor="#B20D8F" style="background-color:#B20D8F;font-size:1px;line-height:3px;">&nbsp;</td>
                                  <td width="20%" height="3" bgcolor="#E01757" style="background-color:#E01757;font-size:1px;line-height:3px;">&nbsp;</td>
                                </tr>
                              </table>
                            </td>
                          </tr>
                          <tr>
                            <td bgcolor="#181823" style="background-color:#181823;border-left:1px solid #252532;border-right:1px solid #252532;border-bottom:1px solid #252532;padding:32px 32px 28px 32px;">
                              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                                <tr>
                                  <td style="padding:0 0 20px 0;font-size:22px;line-height:28px;color:#F3F3F7;"><strong>""")
                .append(escape(content.title())).append("""
                </strong></td>
                                </tr>
                                <tr>
                                  <td style="padding:0 0 14px 0;font-size:15px;line-height:24px;color:#F3F3F7;">""")
                .append(escape(content.greeting())).append("""
                </td>
                                </tr>
                """);

        for (int index = 0; index < content.paragraphs().size(); index++) {
            String paragraph = content.paragraphs().get(index);
            String color = index == 0 ? "#D4D4DE" : "#A6A7B0";
            String bottomPadding = index == content.paragraphs().size() - 1 ? "22px" : "14px";
            body.append("                <tr>\n")
                    .append("                  <td style=\"padding:0 0 ").append(bottomPadding)
                    .append(" 0;font-size:15px;line-height:24px;color:").append(color).append(";\">")
                    .append(escape(paragraph))
                    .append("</td>\n")
                    .append("                </tr>\n");
        }

        if (content.codeBlock() != null) {
            CodeBlock codeBlock = content.codeBlock();
            String blockBottomPadding = (codeBlock.note() != null && !codeBlock.note().isBlank()) ? "18px" : "24px";
            body.append("                <tr>\n")
                    .append("                  <td style=\"padding:2px 0 ").append(blockBottomPadding)
                    .append(" 0;\">\n")
                    .append("""
                                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0F0F19" style="background-color:#0F0F19;border-top:2px solid #B20D8F;border-right:1px solid #3C2F66;border-bottom:1px solid #3C2F66;border-left:1px solid #3C2F66;">
                                      <tr>
                                        <td align="center" style="padding:26px 24px 26px 38px;font-size:42px;line-height:48px;letter-spacing:14px;color:#F3F3F7;font-family:""")
                    .append(FONT_MONO)
                    .append("""
                ;"><strong>""")
                    .append(escape(codeBlock.code()))
                    .append("""
                </strong></td>
                                      </tr>
                                    </table>
                                  </td>
                                </tr>
                """);
            if (codeBlock.note() != null && !codeBlock.note().isBlank()) {
                body.append(
                        """
                                <tr>
                                  <td style="padding:0 0 18px 0;font-size:14px;line-height:22px;color:#A6A7B0;">""")
                        .append(escape(codeBlock.note()))
                        .append("""
                </td>
                                </tr>
                """);
            }
        }

        if (!content.details().isEmpty()) {
            body.append("""
                                <tr>
                                  <td style="padding:4px 0 22px 0;">
                                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                    """);
            for (int index = 0; index < content.details().size(); index++) {
                DetailRow detail = content.details().get(index);
                String topBorder = index == 0 ? "border-top:1px solid #252532;" : "";
                body.append("                      <tr>\n")
                        .append("                        <td width=\"150\" valign=\"top\" style=\"")
                        .append(topBorder)
                        .append("border-bottom:1px solid #252532;padding:11px 12px 11px 0;font-size:13px;line-height:20px;color:#A6A7B0;\">")
                        .append(escape(detail.label()))
                        .append("</td>\n")
                        .append("                        <td valign=\"top\" style=\"")
                        .append(topBorder)
                        .append("border-bottom:1px solid #252532;padding:11px 0;font-size:13px;line-height:20px;color:#F3F3F7;font-family:")
                        .append(FONT_MONO)
                        .append(";\">")
                        .append(escape(detail.value()))
                        .append("</td>\n")
                        .append("                      </tr>\n");
            }
            body.append("""
                                    </table>
                                  </td>
                                </tr>
                    """);
        }

        if (content.callout() != null && !content.callout().isBlank()) {
            body.append("""
                                <tr>
                                  <td style="padding:2px 0 0 0;font-size:14px;line-height:22px;color:#D4D4DE;">""")
                    .append(escape(content.callout()))
                    .append("""
                </td>
                                </tr>
                    """);
        }

        body.append("""
                              </table>
                            </td>
                          </tr>
                          <tr>
                            <td style="padding:18px 2px 0 2px;font-size:12px;line-height:18px;color:#858590;">""")
                .append(escape(DEFAULT_FOOTER))
                .append("""
                </td>
                          </tr>
                        </table>
                      </td>
                    </tr>
                  </table>
                </body>
                </html>
                """);
        return body.toString();
    }

    private static String escape(String value) {
        return HtmlUtils.htmlEscape(value == null ? "" : value);
    }
}
