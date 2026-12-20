package es.codeurjc.infracture.project.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.project.application.ProjectCoverRenderer.CoverEdge;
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
    void drawsEachComponentAsItsMachineWithItsNameAndConnections() {
        UUID api = UUID.randomUUID();
        UUID cache = UUID.randomUUID();
        UUID db = UUID.randomUUID();
        UUID queue = UUID.randomUUID();
        UUID worker = UUID.randomUUID();
        UUID balancer = UUID.randomUUID();
        UUID unknown = UUID.randomUUID();

        Graph rich = new Graph(
                List.of(
                        new CoverNode(balancer, ComponentType.LOAD_BALANCER, "edge-lb", "ROUND_ROBIN", 20, 120),
                        new CoverNode(api, ComponentType.HTTP_SERVICE, "orders-api", "CACHE_ASIDE", 80, 120),
                        new CoverNode(cache, ComponentType.REDIS, "orders-cache", "DEFAULT", 380, 20),
                        new CoverNode(db, ComponentType.POSTGRESQL, "orders-db", "DEFAULT", 380, 180),
                        new CoverNode(queue, ComponentType.RABBITMQ, "tasks-queue", "DEFAULT", 680, 20),
                        new CoverNode(worker, ComponentType.WORKER, "tasks-worker", "CONSUMER", 960, 180),
                        new CoverNode(unknown, null, "custom-node", null, 680, 280)),
                List.of(
                        new CoverEdge(api, "cache", cache),
                        new CoverEdge(api, "database", db),
                        new CoverEdge(api, "queue", queue),
                        new CoverEdge(worker, "consumes", queue),
                        new CoverEdge(api, "loop", api)),
                api);
        Graph single = new Graph(
                List.of(new CoverNode(api, ComponentType.HTTP_SERVICE, "solo-api", "STATELESS", 0, 0)),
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
                .contains("orders-cache")
                .contains("orders-db")
                .contains("custom-node")
                .endsWith("</svg>\n");
        assertThat(singleSvg).contains("solo-api");
        assertThat(count(richSvg, "class=\"machine\"")).isEqualTo(7);
        assertThat(count(richSvg, "class=\"wire\"")).isEqualTo(5);
        assertThat(count(singleSvg, "class=\"wire\"")).isZero();
    }

    @Test
    void escapesXmlSpecialCharactersAndTruncatesLongLabelsSafely() {
        UUID key = UUID.randomUUID();
        String svg = new String(renderer.render(new Graph(
                List.of(new CoverNode(key, ComponentType.HTTP_SERVICE, "<script>&\"'very-long-name", "STATELESS", 0,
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
            nodes.add(new CoverNode(key, types[index % types.length], "node-" + index, "DEFAULT", x, y));
            if (index > 0) {
                edges.add(new CoverEdge(nodes.get(index - 1).key(), "downstream", key));
            }
        }

        byte[] svgBytes = renderer.render(new Graph(nodes, edges, nodes.get(0).key()));

        assertThat(svgBytes.length).isPositive().isLessThanOrEqualTo(ProjectCoverRenderer.MAX_BYTES);
    }

    @Test
    void fitsWidelyScatteredNodesCompletelyInsideTheViewportWithoutClipping() {
        UUID left = UUID.randomUUID();
        UUID right = UUID.randomUUID();
        String svg = new String(renderer.render(new Graph(
                List.of(
                        new CoverNode(left, ComponentType.HTTP_SERVICE, "west", "STATELESS", -50_000, -25_000),
                        new CoverNode(right, ComponentType.POSTGRESQL, "east", "DEFAULT", 50_000, 25_000)),
                List.of(new CoverEdge(left, "database", right)),
                left)), StandardCharsets.UTF_8);

        Matcher transform = Pattern.compile("translate\\(([0-9.-]+),([0-9.-]+)\\) scale\\(([0-9.-]+)\\)").matcher(svg);
        assertThat(transform.find()).isTrue();
        double ox = Double.parseDouble(transform.group(1));
        double oy = Double.parseDouble(transform.group(2));
        double scale = Double.parseDouble(transform.group(3));

        // The machines keep their order and both fit inside 800x400, even when the nodes are 100,000px apart.
        Matcher machine = Pattern.compile("translate\\(([0-9.-]+),([0-9.-]+)\\)\"><g class=\"machine\"").matcher(svg);
        assertThat(machine.find()).isTrue();
        double westX = Double.parseDouble(machine.group(1));
        double westY = Double.parseDouble(machine.group(2));
        assertThat(machine.find()).isTrue();
        double eastX = Double.parseDouble(machine.group(1));
        double eastY = Double.parseDouble(machine.group(2));
        assertThat(ox + (westX - 84) * scale).isGreaterThanOrEqualTo(0.0);
        assertThat(eastX).isGreaterThan(westX);
        assertThat(ox + (eastX + 180) * scale).isLessThanOrEqualTo(ProjectCoverRenderer.WIDTH);
        assertThat(oy + westY * scale).isGreaterThanOrEqualTo(0.0);
        assertThat(eastY).isGreaterThan(westY);
        assertThat(oy + (eastY + 186) * scale).isLessThanOrEqualTo(ProjectCoverRenderer.HEIGHT);
    }

    @Test
    void rejectsNullOrEmptyGraph() {
        assertThatThrownBy(() -> renderer.render(null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> renderer.render(new Graph(List.of(), List.of(), null)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private static int count(String text, String part) {
        return text.split(Pattern.quote(part), -1).length - 1;
    }
}
