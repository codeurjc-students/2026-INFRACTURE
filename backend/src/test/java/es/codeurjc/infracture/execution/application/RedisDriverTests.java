package es.codeurjc.infracture.execution.application;

import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.execution.domain.ExecutedComponent;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.CommandProbe;
import es.codeurjc.infracture.execution.domain.ExecutionPlan.RunAs;
import java.net.URI;
import java.util.Map;
import org.junit.jupiter.api.Test;

class RedisDriverTests {

    private final RedisDriver driver = new RedisDriver("redis:8-alpine");

    @Test
    void declaresDefaultProfileAndRedisAddressWithoutUser() {
        ExecutedComponent component = redisComponent();

        assertThat(driver.type()).isEqualTo(ComponentType.REDIS);
        assertThat(driver.profiles()).containsExactly("DEFAULT");
        assertThat(driver.httpUrl("c-cache")).isNull();
        assertThat(driver.evidence("c-cache")).isNull();
        assertThat(driver.counters("c-cache", component, Map.of())).isNull();
        assertThat(driver.address("c-cache"))
                .isEqualTo(new ComponentDriver.Address(URI.create("redis://c-cache:6379"), null));
    }

    @Test
    void configuresConfinedInMemoryRedisWithVolatileLruAndExactPongHealthcheck() {
        ExecutedComponent component = redisComponent();
        ComponentDriver.Service service = driver.service(component, Map.of());

        assertThat(service.container().image()).isEqualTo("redis:8-alpine");
        assertThat(service.container().user()).isEqualTo(new RunAs(999, 1000));
        assertThat(service.container().storage()).isEmpty();
        assertThat(service.container().command()).isEqualTo(RedisDriver.COMMAND);
        assertThat(service.container().command().getLast())
                .contains("exec redis-server")
                .contains("--save ''")
                .contains("--appendonly no")
                .contains("--maxmemory 64mb")
                .contains("--maxmemory-policy volatile-lru")
                .contains("--requirepass \"$REDISCLI_AUTH\"");
        assertThat(service.environment()).isEmpty();
        assertThat(service.secrets()).containsExactlyEntriesOf(Map.of("REDISCLI_AUTH", PlanCompilerTests.CACHE));
        assertThat(service.health()).isEqualTo(new CommandProbe(RedisDriver.HEALTH_COMMAND, 2, 2, 15, 60));
        assertThat(((CommandProbe) service.health()).command().getLast()).contains("= PONG");
    }

    private static ExecutedComponent redisComponent() {
        return PlanCompilerTests.cacheAsideExecution(12L).getComponents().stream()
                .filter(component -> component.getType() == ComponentType.REDIS)
                .findFirst()
                .orElseThrow();
    }
}
