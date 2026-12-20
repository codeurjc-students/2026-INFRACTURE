package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.ToDoubleFunction;
import java.util.stream.Stream;
import org.springframework.stereotype.Component;

// Draws the cover of a project from the persisted scenario graph: each component is a machine (the same
// drawings as machine.tsx in the frontend) over a dotted ground that is warmer the more components there are.
// The SVG adapts to light and dark system themes via prefers-color-scheme using DESIGN.md tokens,
// stays sharp at any density, and XML-escapes every persisted label.
@Component
public class ProjectCoverRenderer {

    static final int WIDTH = 800;
    static final int HEIGHT = 400;
    static final int MAX_BYTES = 256 * 1024;

    // A machine is drawn in a 180 by 154 box with its name below.
    private static final double NODE_WIDTH = 180.0;
    private static final double NODE_HEIGHT = 186.0;
    private static final double MACHINE_MIDDLE = 78.0;
    // The canvas leaves wide gaps between nodes; a cover closes them so the machines stay large.
    private static final double MAX_GAP_X = 228.0;
    private static final double MAX_GAP_Y = 188.0;
    // Wires start and end behind the machines, which are drawn later.
    private static final double WIRE_OUT = 130.0;
    private static final double WIRE_IN = 50.0;
    private static final double SELF_LOOP_LIFT = 36.0;
    private static final double WORKLOAD_LEAD = 84.0;
    private static final double PADDING = 24.0;
    private static final double MAX_SCALE = 1.35;
    // Below this scale the names are too small to read on a card, so only a larger cover shows them.
    private static final double READABLE_SCALE = 0.85;
    private static final int MAX_NAME_CHARS = 16;

    private static final String[] HEAT = { "#1f3e7a", "#33346f", "#4a2a86", "#6a2399", "#8a1c96", "#b20d8f" };
    private static final Map<String, String> MACHINES = loadMachines();

    private static final String STYLE_BLOCK = """
            <style>
              :root {
                --ground: #e9e9f1; --ink: #1a1a23; --wire: #85859c;
                --face: #cfcfde; --lit: #e6e6f0; --side: #9a98bd; --top: #f4f4fa; --edge: #6f6f88;
                --hollow: #fbfbfd; --line: #9696ae; --light: #1a1a23;
              }
              @media (prefers-color-scheme: dark) {
                :root {
                  --ground: #12121e; --ink: #f3f3f7; --wire: #8d8da6;
                  --face: #45455c; --lit: #5a5a76; --side: #262348; --top: #66667f; --edge: #a3a3bb;
                  --hollow: #12121d; --line: #80809a; --light: #f3f3f7;
                }
              }
              text { font: 600 23px ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; fill: var(--ink); text-anchor: middle; }
              .machine { fill: none; stroke-linecap: round; stroke-linejoin: round; }
              .f { fill: var(--face); } .h, .c { fill: var(--lit); } .s { fill: var(--side); } .p { fill: var(--top); }
              .g { fill: var(--hollow); } .m { fill: var(--line); } .l { fill: var(--light); }
              .e { stroke: var(--edge); stroke-width: 1.5; } .v { stroke: var(--line); stroke-width: 2; }
              .k { stroke: var(--side); stroke-width: 2; } .t { stroke: var(--line); stroke-width: 5; }
              .a { stroke: var(--light); stroke-width: 5; } .w { stroke: var(--line); stroke-width: 2.5; }
              .wire { fill: none; stroke: var(--wire); stroke-width: 2.5; }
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

        List<CoverNode> nodes = closeGaps(graph.nodes());
        Map<UUID, CoverNode> nodesByKey = new HashMap<>(nodes.size());
        for (CoverNode node : nodes) {
            nodesByKey.put(node.key(), node);
        }
        Viewport viewport = fitViewport(nodes, graph.edges(), nodesByKey, graph.workloadTargetKey());

        StringBuilder svg = new StringBuilder(2048);
        svg.append("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 ")
                .append(WIDTH).append(' ').append(HEIGHT)
                .append("\" width=\"").append(WIDTH).append("\" height=\"").append(HEIGHT).append("\">\n");
        svg.append(STYLE_BLOCK);
        appendGround(svg, nodes.size());
        if (viewport.scale < READABLE_SCALE) {
            svg.append("<style>@media (max-width: 480px) { text { display: none; } }</style>\n");
        }

        svg.append("<g transform=\"translate(").append(fmt(viewport.offsetX)).append(',')
                .append(fmt(viewport.offsetY)).append(") scale(").append(fmtScale(viewport.scale)).append(")\">\n");

        appendEdges(svg, graph.edges(), nodesByKey);
        appendWorkloadEntry(svg, graph.workloadTargetKey(), nodesByKey);
        for (CoverNode node : nodes) {
            appendNode(svg, node);
        }

        svg.append("</g>\n</svg>\n");

        byte[] bytes = svg.toString().getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_BYTES) {
            throw new IllegalStateException("Rendered project cover exceeded safe size bounds: " + bytes.length);
        }
        return bytes;
    }

    private static List<CoverNode> closeGaps(List<CoverNode> nodes) {
        Map<Double, Double> columns = closeGaps(nodes, CoverNode::x, MAX_GAP_X);
        Map<Double, Double> rows = closeGaps(nodes, CoverNode::y, MAX_GAP_Y);
        List<CoverNode> closed = new ArrayList<>(nodes.size());
        for (CoverNode node : nodes) {
            closed.add(new CoverNode(node.key(), node.type(), node.name(), node.profile(), columns.get(node.x()),
                    rows.get(node.y())));
        }
        return closed;
    }

    // Keeps the order along one axis and limits the distance between neighbours.
    private static Map<Double, Double> closeGaps(List<CoverNode> nodes, ToDoubleFunction<CoverNode> axis,
            double maxGap) {
        TreeSet<Double> values = new TreeSet<>();
        nodes.forEach(node -> values.add(axis.applyAsDouble(node)));
        Map<Double, Double> closed = new HashMap<>();
        double previous = values.first();
        double position = 0;
        for (double value : values) {
            position += Math.min(value - previous, maxGap);
            closed.put(value, position);
            previous = value;
        }
        return closed;
    }

    // Two sizes of dots over bands of colour that rise from the bottom like the horizon of the landing.
    private static void appendGround(StringBuilder svg, int components) {
        int bands = Math.min(HEAT.length, components + 1);
        svg.append(
                "<defs>\n<radialGradient id=\"heat\" gradientUnits=\"userSpaceOnUse\" cx=\"400\" cy=\"520\" r=\"640\" gradientTransform=\"translate(400 520) scale(1 0.8) translate(-400 -520)\">\n");
        for (int index = 0; index < bands; index++) {
            String color = HEAT[bands - 1 - index];
            for (double edge : new double[] { index, index + 1.0 }) {
                svg.append("<stop offset=\"").append(fmt(0.2 + 0.76 * edge / bands)).append("\" stop-color=\"")
                        .append(color).append("\"/>");
            }
        }
        svg.append("""
                <stop offset="0.97" stop-color="#1f3e7a" stop-opacity="0.35"/></radialGradient>
                <radialGradient id="near" gradientUnits="userSpaceOnUse" cx="400" cy="520" r="640" gradientTransform="translate(400 520) scale(1 0.8) translate(-400 -520)">
                <stop offset="0.3" stop-color="#fff"/><stop offset="0.86" stop-color="#fff" stop-opacity="0"/></radialGradient>
                <pattern id="small" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="1.5" fill="#fff"/></pattern>
                <pattern id="large" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="3.4" fill="#fff"/></pattern>
                <mask id="dots"><rect width="800" height="400" fill="url(#small)"/></mask>
                <mask id="fade"><rect width="800" height="400" fill="url(#near)"/></mask>
                <mask id="dense"><g mask="url(#fade)"><rect width="800" height="400" fill="url(#large)"/></g></mask>
                </defs>
                <rect width="800" height="400" fill="var(--ground)"/>
                <rect width="800" height="400" fill="url(#heat)" mask="url(#dots)"/>
                <rect width="800" height="400" fill="url(#heat)" mask="url(#dense)"/>
                """);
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
                    : node.x();
            minX = Math.min(minX, left);
            minY = Math.min(minY, node.y());
            maxX = Math.max(maxX, node.x() + NODE_WIDTH);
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
            double x1 = source.x() + WIRE_OUT;
            double x2 = target.x() + WIRE_IN;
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
                        .append("\" class=\"wire\"/>\n");
                continue;
            }

            double x1 = source.x() + WIRE_OUT;
            double y1 = source.y() + MACHINE_MIDDLE;
            double x2 = target.x() + WIRE_IN;
            double y2 = target.y() + MACHINE_MIDDLE;
            double controlOffset = bezierControlOffset(x1, x2);
            double c1x = x1 + controlOffset;
            double c2x = x2 - controlOffset;

            svg.append("<path d=\"M ").append(fmt(x1)).append(' ').append(fmt(y1))
                    .append(" C ").append(fmt(c1x)).append(' ').append(fmt(y1))
                    .append(", ").append(fmt(c2x)).append(' ').append(fmt(y2))
                    .append(", ").append(fmt(x2)).append(' ').append(fmt(y2))
                    .append("\" class=\"wire\"/>\n");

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
        double startX = target.x() - WORKLOAD_LEAD + (target.type() == ComponentType.LOAD_BALANCER ? 0 : 20);
        double y = target.y() + MACHINE_MIDDLE;
        for (int index = 0; index < 4; index++) {
            svg.append("<circle cx=\"").append(fmt(startX + 4 + index * 24.0)).append("\" cy=\"").append(fmt(y))
                    .append("\" r=\"").append(fmt(2.5 + index * 1.2)).append("\" fill=\"var(--ink)\"/>\n");
        }
    }

    private static void appendNode(StringBuilder svg, CoverNode node) {
        String name = node.name() == null || node.name().isBlank() ? "Unnamed" : node.name();
        svg.append("<g transform=\"translate(").append(fmt(node.x())).append(',').append(fmt(node.y()))
                .append(")\"><g class=\"machine\">")
                .append(MACHINES.get(node.type() == null ? "OTHER" : node.type().name()))
                .append("</g><text x=\"86\" y=\"178\">").append(escapeXml(truncate(name, MAX_NAME_CHARS)))
                .append("</text></g>\n");
    }

    private static Map<String, String> loadMachines() {
        Map<String, String> machines = new HashMap<>();
        Stream.concat(Stream.of(ComponentType.values()).map(Enum::name), Stream.of("OTHER")).forEach(type -> {
            String resource = "/covers/" + type.toLowerCase(Locale.ROOT) + ".svgpart";
            try (InputStream input = ProjectCoverRenderer.class.getResourceAsStream(resource)) {
                if (input == null) {
                    throw new IllegalStateException("Missing cover drawing " + resource);
                }
                machines.put(type, new String(input.readAllBytes(), StandardCharsets.UTF_8).trim());
            } catch (IOException exception) {
                throw new UncheckedIOException(exception);
            }
        });
        return Map.copyOf(machines);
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
