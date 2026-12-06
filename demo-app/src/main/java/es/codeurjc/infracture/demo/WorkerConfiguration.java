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

// Configures the Worker's single-consumer RabbitMQ listener with prefetch=1, manual ACK, and bounded shutdown.
// Declares both shared queues before starting consumption and exposes a health indicator verifying the consumer
// is actually active, not only that the broker responds.
@Configuration
@ConditionalOnExpression("!'${QUEUE_URL:}'.isEmpty() && '${APP_ROLE:}' == 'worker'")
public class WorkerConfiguration {

    @Bean
    public SimpleMessageListenerContainer workerListenerContainer(
            CachingConnectionFactory connectionFactory,
            RabbitAdmin admin,
            WorkerTaskConsumer consumer,
            @Value("${infracture.worker.shutdown-timeout-ms:4000}") long shutdownTimeoutMs) {
        TaskTopology.declareQueues(admin);

        SimpleMessageListenerContainer container = new SimpleMessageListenerContainer(connectionFactory);
        container.setQueueNames(TaskTopology.TASKS_QUEUE);
        container.setAcknowledgeMode(AcknowledgeMode.MANUAL);
        container.setPrefetchCount(1);
        container.setConcurrentConsumers(1);
        container.setMaxConcurrentConsumers(1);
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
