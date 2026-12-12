package es.codeurjc.infracture.demo;

import org.springframework.amqp.core.AcknowledgeMode;
import org.springframework.amqp.rabbit.connection.CachingConnectionFactory;
import org.springframework.amqp.rabbit.core.RabbitAdmin;
import org.springframework.amqp.rabbit.listener.SimpleMessageListenerContainer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

// Declares both queues before consuming. Healthy means a consumer is active, not only that the broker responds.
@Configuration
@ConditionalOnExpression("!'${QUEUE_URL:}'.isEmpty() && '${APP_ROLE:}' == 'worker'")
public class WorkerConfiguration {

    @Bean
    public SimpleMessageListenerContainer workerListenerContainer(
            CachingConnectionFactory connectionFactory,
            RabbitAdmin admin,
            WorkerTaskConsumer consumer,
            @Value("${CONCURRENCY:1}") int concurrency,
            @Value("${infracture.worker.shutdown-timeout-ms:4000}") long shutdownTimeoutMs) {
        if (concurrency < TaskTopology.MIN_CONCURRENCY || concurrency > TaskTopology.MAX_CONCURRENCY) {
            throw new IllegalStateException("CONCURRENCY must be between %d and %d"
                    .formatted(TaskTopology.MIN_CONCURRENCY, TaskTopology.MAX_CONCURRENCY));
        }
        TaskTopology.declareQueues(admin);

        SimpleMessageListenerContainer container = new SimpleMessageListenerContainer(connectionFactory);
        container.setQueueNames(TaskTopology.TASKS_QUEUE);
        container.setAcknowledgeMode(AcknowledgeMode.MANUAL);
        container.setPrefetchCount(1);
        container.setConcurrentConsumers(concurrency);
        container.setMaxConcurrentConsumers(concurrency);
        container.setShutdownTimeout(shutdownTimeoutMs);
        container.setForceCloseChannel(true);
        consumer.setRunningSupplier(container::isRunning);
        container.setMessageListener(consumer);
        return container;
    }

    @Bean
    public HealthIndicator workerConsumerHealthIndicator(SimpleMessageListenerContainer workerListenerContainer) {
        return () -> {
            boolean running = workerListenerContainer.isRunning();
            int activeConsumers = workerListenerContainer.getActiveConsumerCount();
            if (running && activeConsumers > 0) {
                return Health.up().withDetail("activeConsumers", activeConsumers).build();
            }
            return Health.down()
                    .withDetail("running", running)
                    .withDetail("activeConsumers", activeConsumers)
                    .build();
        };
    }
}
