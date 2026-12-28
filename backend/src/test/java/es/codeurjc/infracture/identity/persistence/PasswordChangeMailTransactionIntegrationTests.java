package es.codeurjc.infracture.identity.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.shared.TestDatabase;
import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import java.util.Properties;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@TestPropertySource("classpath:admin-test.properties")
class PasswordChangeMailTransactionIntegrationTests {

    private static final String PASSWORD = "A secure transaction password 2026!";
    private static final String NEW_PASSWORD = "Another transaction password 2027!";

    static final TestDatabase testDatabase = TestDatabase.create();

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        testDatabase.register(registry);
    }

    @Autowired
    private UserService userService;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    @Qualifier("taskScheduler")
    private ThreadPoolTaskScheduler taskScheduler;

    // Keeps the real MailDeliveryService and its @TransactionalEventListener(AFTER_COMMIT) active.
    @MockitoBean
    private JavaMailSender mailSender;

    @Test
    void preservesSpringBootsFiveThreadTaskScheduler() {
        assertThat(taskScheduler.getScheduledThreadPoolExecutor().getCorePoolSize()).isEqualTo(5);
    }

    @Test
    void sendsPasswordWarningOnlyAfterCommitAndNeverOnRollback() throws Exception {
        when(mailSender.createMimeMessage()).thenAnswer(inv -> new MimeMessage(Session.getInstance(new Properties())));

        User user = userService.createVerifiedUser("txmail", "Tx Mail User", "txmail@example.com", PASSWORD);
        String originalHash = jdbc.queryForObject(
                "SELECT encoded_password FROM users WHERE id = ?", String.class, user.getId());

        CountDownLatch sentLatch = new CountDownLatch(1);
        AtomicInteger tokenVersionVisibleAtSend = new AtomicInteger(-1);
        AtomicReference<String> hashVisibleAtSend = new AtomicReference<>();

        doAnswer(invocation -> {
            // Runs on MailDeliveryService's virtual thread: query PostgreSQL from a separate connection
            // to prove the password change is already committed before SMTP is touched.
            tokenVersionVisibleAtSend.set(jdbc.queryForObject(
                    "SELECT token_version FROM users WHERE id = ?", Integer.class, user.getId()));
            hashVisibleAtSend.set(jdbc.queryForObject(
                    "SELECT encoded_password FROM users WHERE id = ?", String.class, user.getId()));
            sentLatch.countDown();
            return null;
        }).when(mailSender).send(any(MimeMessage.class));

        // 1. Roll back AFTER changePassword returns: the AFTER_COMMIT listener must never fire.
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            userService.changePassword(user.getId(), PASSWORD, NEW_PASSWORD);
            status.setRollbackOnly();
        });

        assertThat(sentLatch.await(300, TimeUnit.MILLISECONDS)).isFalse();
        verify(mailSender, times(0)).send(any(MimeMessage.class));
        assertThat(jdbc.queryForObject("SELECT token_version FROM users WHERE id = ?", Integer.class, user.getId()))
                .isZero();

        // 2. Commit a real password change: exactly one email is sent after PostgreSQL has the new state.
        userService.changePassword(user.getId(), PASSWORD, NEW_PASSWORD);

        assertThat(sentLatch.await(5, TimeUnit.SECONDS)).isTrue();
        verify(mailSender, times(1)).send(any(MimeMessage.class));
        assertThat(tokenVersionVisibleAtSend.get()).isEqualTo(1);
        assertThat(hashVisibleAtSend.get()).isNotBlank().isNotEqualTo(originalHash);
    }
}
