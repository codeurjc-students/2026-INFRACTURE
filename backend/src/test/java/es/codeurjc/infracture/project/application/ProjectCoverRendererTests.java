package es.codeurjc.infracture.project.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.project.application.ProjectCoverRenderer.CoverEdge;
import es.codeurjc.infracture.project.application.ProjectCoverRenderer.CoverLoad;
import es.codeurjc.infracture.project.application.ProjectCoverRenderer.CoverNode;
import es.codeurjc.infracture.project.application.ProjectCoverRenderer.Graph;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

class ProjectCoverRendererTests {

    private final ProjectCoverRenderer renderer = new ProjectCoverRenderer();

    @Test
    void rendersThemedVectorSvgWithRealNamesPiecesConnectionsAndLoad() {
        UUID api = UUID.randomUUID();
        UUID cache = UUID.randomUUID();
        UUID db = UUID.randomUUID();
        UUID queue = UUID.randomUUID();
        UUID worker = UUID.randomUUID();
        UUID balancer = UUID.randomUUID();
        UUID unknown = UUID.randomUUID();

        Graph rich = new Graph(
                List.of(
                        new CoverNode(balancer, ComponentType.LOAD_BALANCER, "edge-lb", 20, 120),
                        new CoverNode(api, ComponentType.HTTP_SERVICE, "orders-api", 80, 120),
                        new CoverNode(cache, ComponentType.REDIS, "orders-cache", 380, 20),
                        new CoverNode(db, ComponentType.POSTGRESQL, "orders-db", 380, 180),
                        new CoverNode(queue, ComponentType.RABBITMQ, "tasks-queue", 680, 20),
                        new CoverNode(worker, ComponentType.WORKER, "tasks-worker", 960, 180),
                        new CoverNode(unknown, null, "custom-node", 680, 280)),
                List.of(
                        new CoverEdge(api, "cache", cache),
                        new CoverEdge(api, "database", db),
                        new CoverEdge(api, "queue", queue),
                        new CoverEdge(worker, "consumes", queue),
                        new CoverEdge(api, "loop", api)),
                new CoverLoad(api, 25, null, null));
        Graph single = new Graph(
                List.of(new CoverNode(api, ComponentType.HTTP_SERVICE, "solo-api", 0, 0)),
                List.of(),
                null);

        String richSvg = new String(renderer.render(rich), StandardCharsets.UTF_8);
        String singleSvg = new String(renderer.render(single), StandardCharsets.UTF_8);

        assertThat(richSvg)
                .startsWith("<svg ")
                .contains("viewBox=\"0 0 800 400\"")
                .contains("prefers-color-scheme: dark")
                .contains("orders-api")
                .contains("edge-lb")
                .contains(">25 req/s</text>")
                .contains("orders-cache")
                .contains("orders-db")
                .contains("<g id=\"REDIS\"", "<use href=\"#REDIS\"", "<use href=\"#LOAD\"", "<use href=\"#OTHER\"")
                .endsWith("</svg>\n");
        assertThat(singleSvg)
                .contains("solo-api")
                .isNotEqualTo(richSvg);
    }

    @Test
    void drawsTheWireOfAWorkerFromTheQueueItReads() {
        UUID queue = UUID.randomUUID();
        UUID worker = UUID.randomUUID();
        String svg = new String(renderer.render(new Graph(
                List.of(
                        new CoverNode(queue, ComponentType.RABBITMQ, "queue", 0, 0),
                        new CoverNode(worker, ComponentType.WORKER, "worker", 320, 0)),
                List.of(new CoverEdge(worker, "queue", queue)),
                null)), StandardCharsets.UTF_8);

        // Leaves the right side of the queue (112 + (163 - 90) * 1.35) and enters the left side of the worker.
        assertThat(svg).containsPattern("class=\"wire\" d=\"M210\\.55 75\\.00C[0-9. ]+ 363\\.15 75\\.00\"");
    }

    @Test
    void escapesXmlSpecialCharactersAndTruncatesLongLabelsSafely() {
        UUID key = UUID.randomUUID();
        String svg = new String(renderer.render(new Graph(
                List.of(new CoverNode(key, ComponentType.HTTP_SERVICE, "<script>&\"'very-long-name", 0,
                        0)),
                List.of(),
                null)), StandardCharsets.UTF_8);

        assertThat(svg)
                .doesNotContain("<script>")
                .contains("&lt;script&gt;&amp;&quot;&#39;");
    }

    @Test
    void handlesWideCoordinatesAndMaximumComponentCountWithinSizeBounds() {
        List<CoverNode> nodes = new ArrayList<>();
        List<CoverEdge> edges = new ArrayList<>();
        for (int index = 0; index < 50; index++) {
            UUID key = UUID.randomUUID();
            double x = (index % 10) * 320.0 - 1000.0;
            double y = (index / 10) * 200.0 - 400.0;
            ComponentType[] types = ComponentType.values();
            nodes.add(new CoverNode(key, types[index % types.length], "node-" + index, x, y));
            if (index > 0) {
                edges.add(new CoverEdge(nodes.get(index - 1).key(), "downstream", key));
            }
        }

        byte[] svgBytes = renderer.render(new Graph(nodes, edges, new CoverLoad(nodes.get(0).key(), null, null, null)));

        assertThat(svgBytes.length).isPositive().isLessThanOrEqualTo(ProjectCoverRenderer.MAX_BYTES);
    }

    @Test
    void fitsWidelyScatteredNodesCompletelyInsideTheViewportWithoutClipping() {
        UUID left = UUID.randomUUID();
        UUID right = UUID.randomUUID();
        String svg = new String(renderer.render(new Graph(
                List.of(
                        new CoverNode(left, ComponentType.HTTP_SERVICE, "west", -50_000, -25_000),
                        new CoverNode(right, ComponentType.POSTGRESQL, "east", 50_000, 25_000)),
                List.of(new CoverEdge(left, "database", right)),
                new CoverLoad(left, 5, null, null))), StandardCharsets.UTF_8);

        Matcher transform = Pattern.compile("translate\\(([0-9.-]+),([0-9.-]+)\\) scale\\(([0-9.-]+)\\)").matcher(svg);
        assertThat(transform.find()).isTrue();
        double ox = Double.parseDouble(transform.group(1));
        double oy = Double.parseDouble(transform.group(2));
        double scale = Double.parseDouble(transform.group(3));

        // Both extremes (including workload lead on the left and full card width/height on the right) fit inside
        // 800x400 with padding even when nodes are 100,000px apart.
        assertThat(ox + (-50_000 - 280) * scale).isGreaterThanOrEqualTo(0.0);
        assertThat(ox + (50_000 + 224) * scale).isLessThanOrEqualTo(ProjectCoverRenderer.WIDTH);
        assertThat(oy + (-25_000) * scale).isGreaterThanOrEqualTo(0.0);
        assertThat(oy + (25_000 + 154) * scale).isLessThanOrEqualTo(ProjectCoverRenderer.HEIGHT);
    }

    @Test
    void drawsAMovedLoadWhereItStandsWithItsWireToTheTarget() {
        UUID api = UUID.randomUUID();
        List<CoverNode> nodes = List.of(new CoverNode(api, ComponentType.HTTP_SERVICE, "orders-api", 0, 0));

        String beside = new String(renderer.render(new Graph(nodes, List.of(),
                new CoverLoad(api, 5, null, null))), StandardCharsets.UTF_8);
        String moved = new String(renderer.render(new Graph(nodes, List.of(),
                new CoverLoad(api, 5, 40.0, 600.0))), StandardCharsets.UTF_8);

        // 121.5 is the drawing's own space at the cover's scale: half its 180 px at 1.35.
        assertThat(beside).contains("<use href=\"#LOAD\" transform=\"translate(-289.50,");
        assertThat(moved).contains("<use href=\"#LOAD\" transform=\"translate(30.50,");
        double[] wire = numbers(moved, "<path class=\"wire load\" d=\"M([0-9.-]+) ([0-9.-]+)C");
        assertThat(wire[1]).isEqualTo(675.0);

        double[] frame = numbers(moved, "translate\\(([0-9.-]+),([0-9.-]+)\\) scale\\(([0-9.-]+)\\)");
        assertThat(frame[1] + (600 + 154) * frame[2]).isLessThanOrEqualTo(ProjectCoverRenderer.HEIGHT);
    }

    private static double[] numbers(String svg, String pattern) {
        Matcher matcher = Pattern.compile(pattern).matcher(svg);
        assertThat(matcher.find()).isTrue();
        double[] values = new double[matcher.groupCount()];
        for (int index = 0; index < values.length; index++) {
            values[index] = Double.parseDouble(matcher.group(index + 1));
        }
        return values;
    }

    @Test
    void rejectsNullOrEmptyGraph() {
        assertThatThrownBy(() -> renderer.render(null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> renderer.render(new Graph(List.of(), List.of(), null)))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
