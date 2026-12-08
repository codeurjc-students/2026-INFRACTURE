package es.codeurjc.infracture.execution.application;

import es.codeurjc.infracture.execution.domain.ExecutionPlan;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Counters;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricSeries;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Node;
import jakarta.annotation.PreDestroy;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

// Reads the Prometheus counters declared by each node of an execution plan. All nodes are asked at once so one
// slow or unreachable service does not delay the rest; a node that does not answer is simply left out.
@Component
public class CounterScraper {

    private static final Duration DEFAULT_TIMEOUT = Duration.ofSeconds(3);

    private final Duration timeout;
    private final HttpClient client;

    @Autowired
    public CounterScraper() {
        this(DEFAULT_TIMEOUT);
    }

    CounterScraper(Duration timeout) {
        this.timeout = timeout;
        this.client = HttpClient.newBuilder().connectTimeout(timeout).build();
    }

    @PreDestroy
    void close() {
        client.close();
    }

    public Map<UUID, Map<String, Double>> scrape(ExecutionPlan plan) {
        Map<UUID, CompletableFuture<Map<String, Double>>> requests = new LinkedHashMap<>();
        for (Node node : plan.nodes()) {
            Counters counters = node.counters();
            if (counters == null || counters.series().isEmpty()) {
                continue;
            }
            HttpRequest request = HttpRequest.newBuilder(counters.endpoint()).timeout(timeout).GET().build();
            requests.put(node.key(), client.sendAsync(request, HttpResponse.BodyHandlers.ofString())
                    .thenApply(response -> response.statusCode() / 100 == 2
                            ? parse(response.body(), counters.series())
                            : null)
                    .completeOnTimeout(null, timeout.toMillis(), TimeUnit.MILLISECONDS)
                    .exceptionally(_ -> null));
        }
        if (requests.isEmpty()) {
            return Map.of();
        }
        Map<UUID, Map<String, Double>> readings = new LinkedHashMap<>();
        requests.forEach((key, future) -> {
            Map<String, Double> values = future.join();
            if (values != null) {
                readings.put(key, values);
            }
        });
        return readings;
    }

    // Sums each declared Prometheus series across all matching label sets (an empty label matcher matches every
    // label set). A series absent from the response stays absent rather than reading as zero.
    static Map<String, Double> parse(String body, Map<String, MetricSeries> series) {
        Map<String, List<Map.Entry<String, MetricSeries>>> byMetric = new HashMap<>();
        series.forEach((name, spec) -> byMetric.computeIfAbsent(spec.metric(), _ -> new ArrayList<>())
                .add(Map.entry(name, spec)));
        Map<String, Double> totals = new HashMap<>();
        body.lines().forEach(raw -> {
            String line = raw.stripLeading();
            if (line.isEmpty() || line.charAt(0) == '#') {
                return;
            }
            int nameEnd = findMetricNameEnd(line);
            if (nameEnd <= 0) {
                return;
            }
            List<Map.Entry<String, MetricSeries>> targets = byMetric.get(line.substring(0, nameEnd));
            if (targets == null) {
                return;
            }
            int closeBrace = -1;
            int afterLabels = nameEnd;
            if (line.charAt(nameEnd) == '{') {
                int afterBrace = findClosingBrace(line, nameEnd + 1);
                if (afterBrace < 0) {
                    return;
                }
                closeBrace = afterBrace - 1;
                afterLabels = afterBrace;
            }
            int valueStart = skipSpace(line, afterLabels);
            if (valueStart < 0) {
                return;
            }
            Double value = parseValue(line, valueStart);
            if (value == null) {
                return;
            }
            Map<String, String> sampleLabels = null;
            boolean needsLabels = targets.stream().anyMatch(entry -> !entry.getValue().labels().isEmpty());
            if (needsLabels) {
                sampleLabels = closeBrace < 0 ? Map.of() : parseLabels(line, nameEnd + 1, closeBrace);
                if (sampleLabels == null) {
                    return;
                }
            }
            for (Map.Entry<String, MetricSeries> target : targets) {
                if (matches(sampleLabels, target.getValue().labels())) {
                    totals.merge(target.getKey(), value, Double::sum);
                }
            }
        });
        Map<String, Double> result = new LinkedHashMap<>();
        series.keySet().forEach(name -> {
            Double total = totals.get(name);
            if (total != null) {
                result.put(name, total);
            }
        });
        return result;
    }

    private static boolean matches(Map<String, String> sampleLabels, Map<String, String> required) {
        if (required.isEmpty()) {
            return true;
        }
        if (sampleLabels == null || sampleLabels.size() < required.size()) {
            return false;
        }
        for (Map.Entry<String, String> entry : required.entrySet()) {
            if (!Objects.equals(sampleLabels.get(entry.getKey()), entry.getValue())) {
                return false;
            }
        }
        return true;
    }

    // Parses Prometheus label pairs inside `{...}`, handling escaped quotes, backslashes and newlines.
    // Returns null if the label block is malformed.
    private static Map<String, String> parseLabels(String line, int start, int end) {
        Map<String, String> labels = new HashMap<>();
        int i = start;
        while (i < end) {
            i = skipWhitespace(line, i, end);
            if (i >= end) {
                break;
            }
            int keyStart = i;
            while (i < end && line.charAt(i) != '=' && !isSpace(line.charAt(i))) {
                i++;
            }
            String key = line.substring(keyStart, i);
            i = skipWhitespace(line, i, end);
            if (key.isEmpty() || i >= end || line.charAt(i) != '=') {
                return null;
            }
            i = skipWhitespace(line, i + 1, end);
            if (i >= end || line.charAt(i) != '"') {
                return null;
            }
            i++;
            StringBuilder value = new StringBuilder();
            boolean closed = false;
            while (i < end) {
                char c = line.charAt(i++);
                if (c == '\\') {
                    if (i >= end) {
                        return null;
                    }
                    char escaped = line.charAt(i++);
                    value.append(switch (escaped) {
                        case 'n' -> '\n';
                        case '"' -> '"';
                        case '\\' -> '\\';
                        default -> escaped;
                    });
                } else if (c == '"') {
                    closed = true;
                    break;
                } else {
                    value.append(c);
                }
            }
            if (!closed) {
                return null;
            }
            labels.put(key, value.toString());
            i = skipWhitespace(line, i, end);
            if (i < end) {
                if (line.charAt(i) != ',') {
                    return null;
                }
                i++;
            }
        }
        return labels;
    }

    private static int findMetricNameEnd(String line) {
        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            if (c == '{' || isSpace(c)) {
                return i;
            }
        }
        return -1;
    }

    private static int skipSpace(String line, int index) {
        int i = index;
        while (i < line.length() && isSpace(line.charAt(i))) {
            i++;
        }
        return i > index && i < line.length() ? i : -1;
    }

    private static int skipWhitespace(String line, int index, int end) {
        int i = index;
        while (i < end && isSpace(line.charAt(i))) {
            i++;
        }
        return i;
    }

    private static boolean isSpace(char c) {
        return c == ' ' || c == '\t';
    }

    private static int findClosingBrace(String line, int start) {
        boolean inQuotes = false;
        boolean escaped = false;
        for (int i = start; i < line.length(); i++) {
            char c = line.charAt(i);
            if (inQuotes) {
                if (escaped) {
                    escaped = false;
                } else if (c == '\\') {
                    escaped = true;
                } else if (c == '"') {
                    inQuotes = false;
                }
            } else if (c == '"') {
                inQuotes = true;
            } else if (c == '}') {
                return i + 1;
            }
        }
        return -1;
    }

    private static Double parseValue(String line, int start) {
        int end = start;
        while (end < line.length() && !isSpace(line.charAt(end))) {
            end++;
        }
        try {
            double value = Double.parseDouble(line.substring(start, end));
            return Double.isFinite(value) && value >= 0 ? value : null;
        } catch (NumberFormatException _) {
            return null;
        }
    }
}
