package es.codeurjc.infracture.demo;

import com.rabbitmq.client.ConnectionFactory;
import java.net.URI;
import org.springframework.amqp.rabbit.connection.CachingConnectionFactory;
import org.springframework.amqp.rabbit.core.RabbitAdmin;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

// The experiment's RabbitMQ, active whenever QUEUE_URL is provided (QUEUE_PRODUCER, Worker CONSUMER).
// Actuator's RabbitHealthContributorAutoConfiguration detects the RabbitTemplate bean and checks the broker
// in /health; short socket/RPC timeouts cap wait times on connection failures, though a frozen broker can
// keep reporting UP from an existing cached connection until the heartbeat or a channel RPC detects it.
@Configuration
@ConditionalOnProperty(name = "QUEUE_URL")
public class QueueConfiguration {

    private static final int DEFAULT_PORT = 5672;
    private static final int IO_TIMEOUT_MS = 1500;
    private static final int HEARTBEAT_SECONDS = 5;

    @Bean
    public CachingConnectionFactory rabbitConnectionFactory(
            @Value("${QUEUE_URL}") String url,
            @Value("${QUEUE_USER:}") String user,
            @Value("${QUEUE_PASSWORD:}") String password) {
        URI uri = URI.create(url);
        if (!"amqp".equals(uri.getScheme()) || uri.getHost() == null || uri.getHost().isBlank()) {
            throw new IllegalStateException("QUEUE_URL must start with amqp:// and include a host");
        }
        int port = uri.getPort() > 0 ? uri.getPort() : DEFAULT_PORT;

        ConnectionFactory raw = new ConnectionFactory();
        raw.setHost(uri.getHost());
        raw.setPort(port);
        if (!user.isEmpty()) {
            raw.setUsername(user);
        }
        if (!password.isEmpty()) {
            raw.setPassword(password);
        }
        raw.setConnectionTimeout(IO_TIMEOUT_MS);
        raw.setHandshakeTimeout(IO_TIMEOUT_MS);
        raw.setChannelRpcTimeout(IO_TIMEOUT_MS);
        raw.setRequestedHeartbeat(HEARTBEAT_SECONDS);
        // Spring's CachingConnectionFactory manages reconnection; amqp-client auto-recovery should stay off.
        raw.setAutomaticRecoveryEnabled(false);

        CachingConnectionFactory factory = new CachingConnectionFactory(raw);
        factory.setPublisherConfirmType(CachingConnectionFactory.ConfirmType.CORRELATED);
        factory.setPublisherReturns(true);
        factory.setChannelCheckoutTimeout(IO_TIMEOUT_MS);
        factory.setCloseTimeout(IO_TIMEOUT_MS);
        return factory;
    }

    @Bean
    public RabbitAdmin rabbitAdmin(CachingConnectionFactory connectionFactory) {
        RabbitAdmin admin = new RabbitAdmin(connectionFactory);
        admin.setAutoStartup(false);
        return admin;
    }

    @Bean
    public RabbitTemplate rabbitTemplate(CachingConnectionFactory connectionFactory) {
        RabbitTemplate template = new RabbitTemplate(connectionFactory);
        // Separate publisher connection prevents broker flow-control alarms from deadlocking consumer ACKs.
        template.setUsePublisherConnection(true);
        // Mandatory ensures unroutable messages trigger a return before the broker ack, preventing false 202s.
        template.setMandatory(true);
        // CorrelationData records the returned message; an explicit callback avoids RabbitTemplate's fallback warning.
        template.setReturnsCallback(_ -> {
        });
        return template;
    }
}
