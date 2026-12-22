package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

// Renders a themed SVG thumbnail directly from the persisted scenario graph.
// The SVG adapts to light and dark system themes via prefers-color-scheme using DESIGN.md tokens,
// stays sharp at any density, and XML-escapes every persisted label.
@Component
public class ProjectCoverRenderer {

    static final int WIDTH = 800;
    static final int HEIGHT = 400;
    static final int MAX_BYTES = 256 * 1024;

    // The geometry of canvas-pieces.ts: every drawing lives in the same 180x154 space and its wires meet it on
    // one horizontal axis.
    private static final double NODE_WIDTH = 224.0;
    private static final double AXIS = 75.0;
    private static final double PIECE_CENTRE = 90.0;
    private static final double WORKLOAD_LEAD = 280.0;
    private static final double PORT_GAP = 30.0;
    // A cover is seen small: its pieces are drawn larger than on the canvas, at the same positions.
    private static final double GROWTH = 1.35;
    private static final double PIECE_TOP = AXIS * GROWTH - AXIS;
    private static final double PIECE_BOTTOM = AXIS + (148.0 - AXIS) * GROWTH;
    private static final double NAME_ROOM = 40.0;
    private static final double PADDING = 36.0;
    private static final double MAX_SCALE = 1.3;
    // Names keep a readable size as the drawing shrinks, and leave when even that is too small to read.
    private static final double NAME_SIZE = 14.0;
    private static final double MIN_NAME_UNITS = 19.0;
    private static final double MAX_NAME_UNITS = 32.0;
    private static final double MIN_NAMED_SCALE = 0.3;
    private static final int MAX_NAME_CHARS = 18;

    private static final String STYLE_BLOCK = """
            <style>
              :root {
                --ground: #ededf2;
                --dot: #d0d0dc;
                --ink: #1a1a23;
                --connection: #858590;
              }
              @media (prefers-color-scheme: dark) {
                :root {
                  --ground: #0f0f19;
                  --dot: #262636;
                  --ink: #f3f3f7;
                  --connection: #62626f;
                }
              }
              .ui { font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
              .wire { fill: none; stroke: var(--connection); stroke-width: 1.8; vector-effect: non-scaling-stroke; }
              .load { stroke-dasharray: 2 6; stroke-linecap: round; }
              :root {
                --top: #fff; --left: #f5f5f9; --right: #e3e3ec; --line: #8d8d9f; --fine: #c3c3d0; --open: #d5d5e0;
                --turn: #12121d08; --lit-top: #5a5a76; --lit-left: #33334a; --lit-right: #1f1f30;
                --lit-line: #12121d; --lit-fine: #9a9ab2; --led: #fff;
              }
              @media (prefers-color-scheme: dark) {
                :root {
                  --top: #3a3a52; --left: #27273d; --right: #1c1c2e; --line: #83839c; --fine: #55556e; --open: #0f0f19;
                  --turn: #12121d17; --lit-top: #fff; --lit-left: #d9d9e6; --lit-right: #a9a9bf;
                  --lit-line: #f3f3f7; --lit-fine: #5a5a76; --led: #3a3a52;
                }
              }
              .piece { fill: none; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
              .x { fill: var(--right); stroke: var(--line); } .y { fill: var(--left); stroke: var(--line); }
              .z { fill: var(--top); stroke: var(--line); } .turn { fill: var(--turn); }
              .v { stroke: var(--fine); } .o { fill: var(--open); stroke: var(--fine); }
              .on { fill: var(--lit-left); } .off { fill: var(--fine); } .led { fill: var(--led); }
              .arm { stroke: var(--line); stroke-width: 2.5; }
              .cable { stroke: var(--line); stroke-width: 8; } .core { stroke: var(--top); stroke-width: 6; }
              .lit .cable { stroke: var(--lit-line); } .lit .core { stroke: var(--lit-top); }
              .track { stroke: var(--lit-fine); stroke-width: 2; }
              .lit .x { fill: var(--lit-right); stroke: var(--lit-line); }
              .lit .y { fill: var(--lit-left); stroke: var(--lit-line); }
              .lit .z { fill: var(--lit-top); stroke: var(--lit-line); }
              .ink { stroke: var(--lit-fine); }
            </style>
            """;

    private static final String LOAD = "LOAD";
    private static final String OTHER = "OTHER";
    private static final Map<String, Piece> PIECES = loadPieces();

    public record CoverNode(UUID key, ComponentType type, String name, double x, double y) {
    }

    public record CoverEdge(UUID sourceKey, String port, UUID targetKey) {
    }

    // The load as the cover draws it. The rate is null when its profile has none, and the position when it stands
    // beside its target.
    public record CoverLoad(UUID targetKey, Integer requestsPerSecond, Double x, Double y) {

        CoverLoad placedBeside(CoverNode target) {
            return x != null ? this
                    : new CoverLoad(targetKey, requestsPerSecond, target.x() - WORKLOAD_LEAD, target.y());
        }
    }

    public record Graph(List<CoverNode> nodes, List<CoverEdge> edges, CoverLoad load) {
    }

    // A drawing and where its wires enter and leave it, in its own space.
    private record Piece(String id, double left, double right, String markup) {
    }

    public byte[] render(Graph graph) {
        if (graph == null || graph.nodes().isEmpty()) {
            throw new IllegalArgumentException("Cover rendering requires at least one component");
        }

        Map<UUID, CoverNode> nodesByKey = new HashMap<>(graph.nodes().size());
        for (CoverNode node : graph.nodes()) {
            nodesByKey.put(node.key(), node);
        }
        CoverNode loadTarget = graph.load() == null ? null : nodesByKey.get(graph.load().targetKey());
        CoverLoad load = loadTarget == null ? null : graph.load().placedBeside(loadTarget);
        Viewport viewport = fitViewport(graph.nodes(), load);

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
                """);
        // Each drawing is written once, however many components use it.
        Stream.concat(graph.nodes().stream().map(node -> piece(node.type())),
                loadTarget == null ? Stream.empty() : Stream.of(PIECES.get(LOAD)))
                .distinct()
                .forEach(piece -> svg.append("<g id=\"").append(piece.id()).append("\" class=\"piece\">")
                        .append(piece.markup()).append("</g>\n"));
        svg.append("</defs>\n");
        svg.append("<rect width=\"").append(WIDTH).append("\" height=\"").append(HEIGHT)
                .append("\" fill=\"var(--ground)\"/>\n");
        svg.append("<rect width=\"").append(WIDTH).append("\" height=\"").append(HEIGHT)
                .append("\" fill=\"url(#grid)\"/>\n");

        svg.append("<g transform=\"translate(").append(fmt(viewport.offsetX)).append(',')
                .append(fmt(viewport.offsetY)).append(") scale(").append(fmtScale(viewport.scale)).append(")\">\n");

        appendEdges(svg, graph.edges(), nodesByKey);
        if (load != null) {
            appendLoad(svg, load, loadTarget, viewport.scale);
        }
        for (CoverNode node : graph.nodes()) {
            appendNode(svg, node, viewport.scale);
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
    private static Viewport fitViewport(List<CoverNode> nodes, CoverLoad load) {
        double minX = load == null ? Double.POSITIVE_INFINITY : load.x();
        double minY = load == null ? Double.POSITIVE_INFINITY : load.y() - PIECE_TOP;
        double maxX = load == null ? Double.NEGATIVE_INFINITY : load.x() + NODE_WIDTH;
        double maxY = load == null ? Double.NEGATIVE_INFINITY : load.y() + PIECE_BOTTOM + NAME_ROOM;
        for (CoverNode node : nodes) {
            minX = Math.min(minX, node.x());
            minY = Math.min(minY, node.y() - PIECE_TOP);
            maxX = Math.max(maxX, node.x() + NODE_WIDTH);
            maxY = Math.max(maxY, node.y() + PIECE_BOTTOM + NAME_ROOM);
        }

        double spanX = maxX - minX;
        double spanY = maxY - minY;
        double scale = Math.min(
                Math.min((WIDTH - 2 * PADDING) / spanX, (HEIGHT - 2 * PADDING) / spanY), MAX_SCALE);
        double offsetX = (WIDTH - spanX * scale) / 2.0 - minX * scale;
        double offsetY = (HEIGHT - spanY * scale) / 2.0 - minY * scale;
        return new Viewport(scale, offsetX, offsetY);
    }

    private static double side(double nodeX, double pieceX) {
        return nodeX + NODE_WIDTH / 2.0 + (pieceX - PIECE_CENTRE) * GROWTH;
    }

    // Wires follow the messages. A worker's queue connection names the queue it reads from, so that wire leaves
    // the queue and enters the worker.
    private static void appendEdges(StringBuilder svg, List<CoverEdge> edges, Map<UUID, CoverNode> nodesByKey) {
        Map<UUID, List<String>> portsBySource = new HashMap<>();
        for (CoverEdge edge : edges) {
            List<String> ports = portsBySource.computeIfAbsent(edge.sourceKey(), key -> new ArrayList<>());
            if (!ports.contains(edge.port())) {
                ports.add(edge.port());
            }
        }
        for (CoverEdge edge : edges) {
            CoverNode source = nodesByKey.get(edge.sourceKey());
            CoverNode target = nodesByKey.get(edge.targetKey());
            if (source == null || target == null || source.key().equals(target.key())) {
                continue;
            }
            if (source.type() == ComponentType.WORKER && "queue".equals(edge.port())) {
                appendWire(svg, target, source, 0);
                continue;
            }
            List<String> ports = new ArrayList<>(portsBySource.get(edge.sourceKey()));
            if (source.type() == ComponentType.WORKER) {
                ports.remove("queue");
            }
            double shift = (ports.indexOf(edge.port()) - (ports.size() - 1) / 2.0) * PORT_GAP;
            appendWire(svg, source, target, shift);
        }
    }

    private static void appendWire(StringBuilder svg, CoverNode from, CoverNode to, double shift) {
        appendCurve(svg, "wire", side(from.x(), piece(from.type()).right()), from.y() + AXIS + shift, to);
    }

    private static void appendCurve(StringBuilder svg, String style, double x1, double y1, CoverNode to) {
        double x2 = side(to.x(), piece(to.type()).left());
        double y2 = to.y() + AXIS;
        double distance = x2 - x1;
        double bend = distance > 0 ? Math.max(24, distance / 2) : 60 + Math.min(120, -distance / 4);
        svg.append("<path class=\"").append(style).append("\" d=\"M").append(fmt(x1)).append(' ').append(fmt(y1))
                .append('C').append(fmt(x1 + bend)).append(' ').append(fmt(y1))
                .append(' ').append(fmt(x2 - bend)).append(' ').append(fmt(y2))
                .append(' ').append(fmt(x2)).append(' ').append(fmt(y2)).append("\"/>\n");
    }

    private static void appendLoad(StringBuilder svg, CoverLoad load, CoverNode target, double scale) {
        Piece people = PIECES.get(LOAD);
        appendCurve(svg, "wire load", side(load.x(), people.right()), load.y() + AXIS, target);
        appendPiece(svg, people, load.x(), load.y());
        if (load.requestsPerSecond() != null) {
            appendName(svg, load.requestsPerSecond() + " req/s", load.x(), load.y(), scale);
        }
    }

    private static String placement(double x, double y) {
        return "translate(" + fmt(side(x, 0)) + "," + fmt(y - PIECE_TOP) + ") scale(" + GROWTH + ")";
    }

    private static void appendPiece(StringBuilder svg, Piece piece, double x, double y) {
        svg.append("<use href=\"#").append(piece.id()).append("\" transform=\"").append(placement(x, y))
                .append("\"/>\n");
    }

    private static void appendNode(StringBuilder svg, CoverNode node, double scale) {
        appendPiece(svg, piece(node.type()), node.x(), node.y());
        String name = node.name() == null || node.name().isBlank() ? "Unnamed" : node.name();
        appendName(svg, truncate(name, MAX_NAME_CHARS), node.x(), node.y(), scale);
    }

    private static void appendName(StringBuilder svg, String name, double x, double y, double scale) {
        if (scale < MIN_NAMED_SCALE) {
            return;
        }
        double size = Math.clamp(NAME_SIZE / scale, MIN_NAME_UNITS, MAX_NAME_UNITS);
        svg.append("<text class=\"ui\" x=\"").append(fmt(x + NODE_WIDTH / 2.0))
                .append("\" y=\"").append(fmt(y + PIECE_BOTTOM + size))
                .append("\" text-anchor=\"middle\" font-size=\"").append(fmt(size))
                .append("\" font-weight=\"600\" fill=\"var(--ink)\">")
                .append(escapeXml(name)).append("</text>\n");
    }

    // The drawings of the canvas, exported by the frontend: a type, where its wires enter and leave, and its SVG.
    private static Map<String, Piece> loadPieces() {
        ClassPathResource resource = new ClassPathResource("covers/pieces.txt");
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(resource.getInputStream(), StandardCharsets.UTF_8))) {
            return reader.lines()
                    .map(line -> line.split(" ", 4))
                    .collect(Collectors.toUnmodifiableMap(part -> part[0],
                            part -> new Piece(part[0], Double.parseDouble(part[1]), Double.parseDouble(part[2]),
                                    part[3])));
        } catch (IOException exception) {
            throw new IllegalStateException("Could not load the component drawings", exception);
        }
    }

    // A plain box for future types.
    private static Piece piece(ComponentType type) {
        return PIECES.getOrDefault(type == null ? OTHER : type.name(), PIECES.get(OTHER));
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
