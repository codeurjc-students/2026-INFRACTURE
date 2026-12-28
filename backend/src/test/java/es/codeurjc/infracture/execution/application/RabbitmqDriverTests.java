package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.CommandProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Counters;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.MetricSeries;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.RunAs;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.Storage;
import java.net.URI;
import java.util.Map;
import org.junit.jupiter.api.Test;

class RabbitmqDriverTests {

    private final RabbitmqDriver driver = new RabbitmqDriver("rabbitmq:4-management-alpine");

    @Test
    void declaresDefaultProfileAmqpAddressAndPrometheusMetricsWithTypedSeries() {
        ExecutedComponent component = rabbitmqComponent();

        assertThat(driver.type()).isEqualTo(ComponentType.RABBITMQ);
        assertThat(driver.profiles()).containsExactly("DEFAULT");
        assertThat(driver.httpUrl("c-broker")).isNull();
        assertThat(driver.evidence("c-broker")).isNull();
        assertThat(driver.address("c-broker"))
                .isEqualTo(new ComponentDriver.Address(URI.create("amqp://c-broker:5672"), "app"));

        Counters counters = driver.counters("c-broker", component, Map.of());
        assertThat(counters).isNotNull();
        assertThat(counters.endpoint()).isEqualTo(URI.create("http://c-broker:15692/metrics"));
        assertThat(counters.series())
                .containsExactly(
                        Map.entry("messages_ready", MetricSeries.gauge("rabbitmq_queue_messages_ready", "messages")),
                        Map.entry("messages_unacked",
                                MetricSeries.gauge("rabbitmq_queue_messages_unacked", "messages")),
                        Map.entry("messages_published",
                                MetricSeries.counter("rabbitmq_global_messages_routed_total", "messages")),
                        Map.entry("messages_delivered",
                                MetricSeries.counter("rabbitmq_global_messages_delivered_total", "messages")));
    }

    @Test
    void configuresConfinedPersistentRabbitmqWithAlpineUserMemoryWatermarkAndDiagnosticsHealthcheck() {
        ExecutedComponent component = rabbitmqComponent();
        ComponentDriver.Service service = driver.service(component, Map.of());

        assertThat(service.container().image()).isEqualTo("rabbitmq:4-management-alpine");
        assertThat(service.container().command()).isNull();
        assertThat(service.container().user()).isEqualTo(new RunAs(100, 101));
        assertThat(service.container().storage()).containsExactly(Storage.persistent("/var/lib/rabbitmq"));
        assertThat(service.environment())
                .containsExactly(
                        Map.entry("RABBITMQ_DEFAULT_USER", "app"),
                        Map.entry("RABBITMQ_SERVER_ADDITIONAL_ERL_ARGS", RabbitmqDriver.MEMORY_WATERMARK_ERL_ARGS));
        assertThat(service.secrets())
                .containsExactlyEntriesOf(Map.of("RABBITMQ_DEFAULT_PASS", PlanCompilerTests.BROKER));
        assertThat(service.health()).isEqualTo(new CommandProbe(RabbitmqDriver.HEALTH_COMMAND, 3, 5, 15, 60));
    }

    private static ExecutedComponent rabbitmqComponent() {
        return PlanCompilerTests.queueProducerExecution(12L).getComponents().stream()
                .filter(component -> component.getType() == ComponentType.RABBITMQ)
                .findFirst()
                .orElseThrow();
    }
}
