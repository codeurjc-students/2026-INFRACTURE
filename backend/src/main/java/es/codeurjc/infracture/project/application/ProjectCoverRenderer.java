package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;

// Renders a themed SVG thumbnail directly from the persisted scenario graph.
// The SVG adapts to light and dark system themes via prefers-color-scheme using DESIGN.md tokens,
// stays sharp at any density, and XML-escapes every persisted label.
@Component
public class ProjectCoverRenderer {

    static final int WIDTH = 800;
    static final int HEIGHT = 400;
    static final int MAX_BYTES = 256 * 1024;

    private static final double NODE_WIDTH = 224.0;
    private static final double NODE_HEIGHT = 114.0;
    private static final double HANDLE_RADIUS = 4.0;
    private static final double SELF_LOOP_LIFT = 36.0;
    private static final double WORKLOAD_LEAD = 64.0;
    private static final double PADDING = 44.0;
    private static final double MAX_SCALE = 1.5;
    private static final int MAX_NAME_CHARS = 18;
    private static final int MAX_PROFILE_CHARS = 16;
    private static final int MAX_PORT_CHARS = 14;

    private static final String STYLE_BLOCK = """
            <style>
              :root {
                --ground: #ededf2;
                --dot: #d0d0dc;
                --surface: #fbfbfd;
                --surface-selected: #e2e2e9;
                --ink: #1a1a23;
                --ink-muted: #595a64;
                --connection: #858590;
                --border: rgba(26, 26, 35, 0.16);
              }
              @media (prefers-color-scheme: dark) {
                :root {
                  --ground: #0f0f19;
                  --dot: #262636;
                  --surface: #181823;
                  --surface-selected: #252532;
                  --ink: #f3f3f7;
                  --ink-muted: #a6a7b0;
                  --connection: #62626f;
                  --border: rgba(243, 243, 247, 0.14);
                }
              }
              .ui { font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
              .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
            </style>
            """;

    public record CoverNode(UUID key, ComponentType type, String name, String profile, double x, double y) {
    }

    public record CoverEdge(UUID sourceKey, String port, UUID targetKey) {
    }

    public record Graph(List<CoverNode> nodes, List<CoverEdge> edges, UUID workloadTargetKey) {
    }

    public byte[] render(Graph graph) {
        if (graph == null || graph.nodes().isEmpty()) {
            throw new IllegalArgumentException("Cover rendering requires at least one component");
        }

        Map<UUID, CoverNode> nodesByKey = new HashMap<>(graph.nodes().size());
        for (CoverNode node : graph.nodes()) {
            nodesByKey.put(node.key(), node);
        }
        Viewport viewport = fitViewport(graph.nodes(), graph.edges(), nodesByKey, graph.workloadTargetKey());

        StringBuilder svg = new StringBuilder(2048);
        svg.append("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 ")
                .append(WIDTH).append(' ').append(HEIGHT)
                .append("\" width=\"").append(WIDTH).append("\" height=\"").append(HEIGHT).append("\">\n");
        svg.append(STYLE_BLOCK);
        svg.append("""
                <defs>
                  <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
                    <circle cx="12" cy="12" r="1.15" fill="var(--dot)"/>
                  </pattern>
                  <marker id="arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--connection)"/>
                  </marker>
                  <marker id="arrow-ink" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                    <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--ink)"/>
                  </marker>
                </defs>
                """);
        svg.append("<rect width=\"").append(WIDTH).append("\" height=\"").append(HEIGHT)
                .append("\" fill=\"var(--ground)\"/>\n");
        svg.append("<rect width=\"").append(WIDTH).append("\" height=\"").append(HEIGHT)
                .append("\" fill=\"url(#grid)\"/>\n");

        svg.append("<g transform=\"translate(").append(fmt(viewport.offsetX)).append(',')
                .append(fmt(viewport.offsetY)).append(") scale(").append(fmtScale(viewport.scale)).append(")\">\n");

        appendEdges(svg, graph.edges(), nodesByKey);
        appendWorkloadEntry(svg, graph.workloadTargetKey(), nodesByKey);
        for (CoverNode node : graph.nodes()) {
            appendNode(svg, node);
        }

        svg.append("</g>\n</svg>\n");

        byte[] bytes = svg.toString().getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_BYTES) {
            throw new IllegalStateException("Rendered project cover exceeded safe size bounds: " + bytes.length);
        }
        return bytes;
    }

    // Fits and centers the entire graph inside the 800x400 frame (like the canvas Fit View control),
    // with no lower scale clamp so even widely scattered nodes never clip off the edges.
    private static Viewport fitViewport(List<CoverNode> nodes, List<CoverEdge> edges, Map<UUID, CoverNode> nodesByKey,
            UUID workloadTargetKey) {
        double minX = Double.POSITIVE_INFINITY;
        double minY = Double.POSITIVE_INFINITY;
        double maxX = Double.NEGATIVE_INFINITY;
        double maxY = Double.NEGATIVE_INFINITY;

        for (CoverNode node : nodes) {
            double left = node.key().equals(workloadTargetKey)
                    ? node.x() - WORKLOAD_LEAD
                    : node.x() - HANDLE_RADIUS;
            minX = Math.min(minX, left);
            minY = Math.min(minY, node.y());
            maxX = Math.max(maxX, node.x() + NODE_WIDTH + HANDLE_RADIUS);
            maxY = Math.max(maxY, node.y() + NODE_HEIGHT);
        }

        for (CoverEdge edge : edges) {
            CoverNode source = nodesByKey.get(edge.sourceKey());
            CoverNode target = nodesByKey.get(edge.targetKey());
            if (source == null || target == null) {
                continue;
            }
            if (source.key().equals(target.key())) {
                minY = Math.min(minY, source.y() - SELF_LOOP_LIFT);
                continue;
            }
            double x1 = source.x() + NODE_WIDTH;
            double x2 = target.x() - 3.0;
            double controlOffset = bezierControlOffset(x1, x2);
            maxX = Math.max(maxX, x1 + controlOffset * 0.5);
            minX = Math.min(minX, x2 - controlOffset * 0.5);
        }

        double spanX = Math.max(maxX - minX, NODE_WIDTH);
        double spanY = Math.max(maxY - minY, NODE_HEIGHT);
        double usableWidth = WIDTH - 2 * PADDING;
        double usableHeight = HEIGHT - 2 * PADDING;
        double scale = Math.min(Math.min(usableWidth / spanX, usableHeight / spanY), MAX_SCALE);

        double offsetX = (WIDTH - spanX * scale) / 2.0 - minX * scale;
        double offsetY = (HEIGHT - spanY * scale) / 2.0 - minY * scale;
        return new Viewport(scale, offsetX, offsetY);
    }

    private static double bezierControlOffset(double x1, double x2) {
        return Math.max(36.0, Math.min(Math.abs(x2 - x1) * 0.45, 110.0));
    }

    private static void appendEdges(StringBuilder svg, List<CoverEdge> edges, Map<UUID, CoverNode> nodesByKey) {
        for (CoverEdge edge : edges) {
            CoverNode source = nodesByKey.get(edge.sourceKey());
            CoverNode target = nodesByKey.get(edge.targetKey());
            if (source == null || target == null) {
                continue;
            }
            if (source.key().equals(target.key())) {
                double sx = source.x() + NODE_WIDTH * 0.72;
                double ex = source.x() + NODE_WIDTH * 0.28;
                double y = source.y();
                svg.append("<path d=\"M ").append(fmt(sx)).append(' ').append(fmt(y))
                        .append(" C ").append(fmt(sx)).append(' ').append(fmt(y - SELF_LOOP_LIFT))
                        .append(", ").append(fmt(ex)).append(' ').append(fmt(y - SELF_LOOP_LIFT))
                        .append(", ").append(fmt(ex)).append(' ').append(fmt(y - 2))
                        .append("\" fill=\"none\" stroke=\"var(--connection)\" stroke-width=\"1.6\" vector-effect=\"non-scaling-stroke\" marker-end=\"url(#arrow)\"/>\n");
                continue;
            }

            double x1 = source.x() + NODE_WIDTH;
            double y1 = source.y() + NODE_HEIGHT / 2.0;
            double x2 = target.x() - 3.0;
            double y2 = target.y() + NODE_HEIGHT / 2.0;
            double controlOffset = bezierControlOffset(x1, x2);
            double c1x = x1 + controlOffset;
            double c2x = x2 - controlOffset;

            svg.append("<path d=\"M ").append(fmt(x1)).append(' ').append(fmt(y1))
                    .append(" C ").append(fmt(c1x)).append(' ').append(fmt(y1))
                    .append(", ").append(fmt(c2x)).append(' ').append(fmt(y2))
                    .append(", ").append(fmt(x2)).append(' ').append(fmt(y2))
                    .append("\" fill=\"none\" stroke=\"var(--connection)\" stroke-width=\"1.6\" vector-effect=\"non-scaling-stroke\" marker-end=\"url(#arrow)\"/>\n");

            String portLabel = truncate(edge.port(), MAX_PORT_CHARS);
            if (!portLabel.isEmpty()) {
                double midX = (x1 + 3 * c1x + 3 * c2x + x2) / 8.0;
                double midY = (y1 + y2) / 2.0;
                double pillW = portLabel.length() * 6.4 + 12.0;
                svg.append("<rect x=\"").append(fmt(midX - pillW / 2.0))
                        .append("\" y=\"").append(fmt(midY - 9.0))
                        .append("\" width=\"").append(fmt(pillW))
                        .append("\" height=\"18\" rx=\"4\" fill=\"var(--ground)\"/>\n");
                svg.append("<text class=\"mono\" x=\"").append(fmt(midX))
                        .append("\" y=\"").append(fmt(midY + 3.5))
                        .append("\" text-anchor=\"middle\" font-size=\"10.5\" fill=\"var(--ink-muted)\">")
                        .append(escapeXml(portLabel)).append("</text>\n");
            }
        }
    }

    private static void appendWorkloadEntry(StringBuilder svg, UUID workloadTargetKey,
            Map<UUID, CoverNode> nodesByKey) {
        if (workloadTargetKey == null) {
            return;
        }
        CoverNode target = nodesByKey.get(workloadTargetKey);
        if (target == null) {
            return;
        }
        double startX = target.x() - WORKLOAD_LEAD;
        double endX = target.x() - 5.0;
        double y = target.y() + NODE_HEIGHT / 2.0;
        svg.append("<line x1=\"").append(fmt(startX)).append("\" y1=\"").append(fmt(y))
                .append("\" x2=\"").append(fmt(endX)).append("\" y2=\"").append(fmt(y))
                .append("\" stroke=\"var(--ink)\" stroke-width=\"1.6\" stroke-linecap=\"round\" vector-effect=\"non-scaling-stroke\" marker-end=\"url(#arrow-ink)\"/>\n");
        for (int index = 0; index < 3; index++) {
            double dotX = startX + (endX - startX) * (0.2 + index * 0.24);
            svg.append("<circle cx=\"").append(fmt(dotX)).append("\" cy=\"").append(fmt(y))
                    .append("\" r=\"2.8\" fill=\"var(--ink)\"/>\n");
        }
    }

    private static void appendNode(StringBuilder svg, CoverNode node) {
        double x = node.x();
        double y = node.y();
        String typeLabel = typeLabel(node.type());
        String nameLabel = truncate(node.name() == null || node.name().isBlank() ? "Unnamed" : node.name(),
                MAX_NAME_CHARS);
        String profileLabel = truncate(node.profile() == null || node.profile().isBlank() ? "—" : node.profile(),
                MAX_PROFILE_CHARS);

        svg.append("<g transform=\"translate(").append(fmt(x)).append(',').append(fmt(y)).append(")\">\n");
        svg.append("  <rect width=\"").append(fmt(NODE_WIDTH)).append("\" height=\"").append(fmt(NODE_HEIGHT))
                .append("\" rx=\"12\" fill=\"var(--surface)\" stroke=\"var(--border)\" stroke-width=\"1.2\"/>\n");

        // Icon badge (30x30 neutral surface-selected square with Lucide 24x24 icon scaled to 16x16).
        svg.append(
                "  <rect x=\"12\" y=\"12\" width=\"30\" height=\"30\" rx=\"8\" fill=\"var(--surface-selected)\"/>\n");
        svg.append(
                "  <g transform=\"translate(19,19) scale(0.6667)\" fill=\"none\" stroke=\"var(--ink)\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\">")
                .append(lucideIcon(node.type())).append("</g>\n");

        // Header text: component type + saved node name.
        svg.append("  <text class=\"ui\" x=\"52\" y=\"23\" font-size=\"11\" fill=\"var(--ink-muted)\">")
                .append(escapeXml(typeLabel)).append("</text>\n");
        svg.append("  <text class=\"ui\" x=\"52\" y=\"40\" font-size=\"13.5\" font-weight=\"600\" fill=\"var(--ink)\">")
                .append(escapeXml(nameLabel)).append("</text>\n");

        // Configuration inset matching ComponentNodeView's ground-tinted <dl>.
        svg.append("  <rect x=\"12\" y=\"54\" width=\"").append(fmt(NODE_WIDTH - 24))
                .append("\" height=\"48\" rx=\"8\" fill=\"var(--ground)\"/>\n");
        svg.append(
                "  <text class=\"mono\" x=\"22\" y=\"82\" font-size=\"11\" fill=\"var(--ink-muted)\">profile</text>\n");
        svg.append("  <text class=\"mono\" x=\"").append(fmt(NODE_WIDTH - 22))
                .append("\" y=\"82\" text-anchor=\"end\" font-size=\"11\" fill=\"var(--ink)\">")
                .append(escapeXml(profileLabel)).append("</text>\n");

        // Subtle connection handle dots on left and right edges.
        svg.append("  <circle cx=\"0\" cy=\"").append(fmt(NODE_HEIGHT / 2.0))
                .append("\" r=\"4\" fill=\"var(--surface)\" stroke=\"var(--border)\" stroke-width=\"1.2\"/>\n");
        svg.append("  <circle cx=\"").append(fmt(NODE_WIDTH)).append("\" cy=\"").append(fmt(NODE_HEIGHT / 2.0))
                .append("\" r=\"4\" fill=\"var(--surface)\" stroke=\"var(--connection)\" stroke-width=\"1.2\"/>\n");
        svg.append("</g>\n");
    }

    private static String typeLabel(ComponentType type) {
        if (type == null) {
            return "Component";
        }
        return switch (type) {
            case HTTP_SERVICE -> "HTTP Service";
            case WORKER -> "Worker";
            case POSTGRESQL -> "PostgreSQL";
            case REDIS -> "Redis";
            case RABBITMQ -> "RabbitMQ";
            case LOAD_BALANCER -> "Load Balancer";
        };
    }

    // Standard Lucide 24x24 icon paths matching ComponentIcon.tsx, with a Box fallback for future types (#144).
    private static String lucideIcon(ComponentType type) {
        if (type == null) {
            return "<path d=\"M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z\"/><path d=\"m3.3 7 8.7 5 8.7-5\"/><path d=\"M12 22V12\"/>";
        }
        return switch (type) {
            case HTTP_SERVICE ->
                "<rect width=\"20\" height=\"8\" x=\"2\" y=\"2\" rx=\"2\" ry=\"2\"/><rect width=\"20\" height=\"8\" x=\"2\" y=\"14\" rx=\"2\" ry=\"2\"/><line x1=\"6\" x2=\"6.01\" y1=\"6\" y2=\"6\"/><line x1=\"6\" x2=\"6.01\" y1=\"18\" y2=\"18\"/>";
            case WORKER ->
                "<rect width=\"16\" height=\"16\" x=\"4\" y=\"4\" rx=\"2\"/><rect width=\"6\" height=\"6\" x=\"9\" y=\"9\" rx=\"1\"/><path d=\"M15 2v2\"/><path d=\"M15 20v2\"/><path d=\"M2 15h2\"/><path d=\"M2 9h2\"/><path d=\"M20 15h2\"/><path d=\"M20 9h2\"/><path d=\"M9 2v2\"/><path d=\"M9 20v2\"/>";
            case POSTGRESQL ->
                "<ellipse cx=\"12\" cy=\"5\" rx=\"9\" ry=\"3\"/><path d=\"M3 5V19A9 3 0 0 0 21 19V5\"/><path d=\"M3 12A9 3 0 0 0 21 12\"/>";
            case REDIS ->
                "<path d=\"m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z\"/><path d=\"m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65\"/><path d=\"m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65\"/>";
            case RABBITMQ ->
                "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M21 9H3\"/><path d=\"M21 15H3\"/>";
            case LOAD_BALANCER ->
                "<path d=\"M16 3h5v5\"/><path d=\"M8 3H3v5\"/><path d=\"M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3\"/><path d=\"m15 9 6-6\"/>";
        };
    }

    private static String truncate(String value, int maxCodePoints) {
        if (value == null) {
            return "";
        }
        String trimmed = value.trim();
        if (trimmed.codePointCount(0, trimmed.length()) <= maxCodePoints) {
            return trimmed;
        }
        int endIndex = trimmed.offsetByCodePoints(0, maxCodePoints - 1);
        return trimmed.substring(0, endIndex) + "…";
    }

    private static String escapeXml(String value) {
        StringBuilder escaped = new StringBuilder(value.length());
        for (int index = 0; index < value.length(); index++) {
            char ch = value.charAt(index);
            switch (ch) {
                case '&' -> escaped.append("&amp;");
                case '<' -> escaped.append("&lt;");
                case '>' -> escaped.append("&gt;");
                case '"' -> escaped.append("&quot;");
                case '\'' -> escaped.append("&#39;");
                default -> escaped.append(ch);
            }
        }
        return escaped.toString();
    }

    private static String fmt(double value) {
        return String.format(Locale.ROOT, "%.2f", value);
    }

    private static String fmtScale(double value) {
        return String.format(Locale.ROOT, "%.6f", value);
    }

    private record Viewport(double scale, double offsetX, double offsetY) {
    }
}
