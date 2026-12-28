package es.codeurjc.infracture.project.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.identity.application.AccountDeletionService;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

class DeletionReviewLoopTests {

    private static final Duration ACTIVE = Duration.ofSeconds(2);
    private static final Duration IDLE = Duration.ofSeconds(60);

    private final DeletionService deletionService = mock(DeletionService.class);
    private final AccountDeletionService accountDeletionService = mock(AccountDeletionService.class);
    private final DeletionReviewLoop loop = new DeletionReviewLoop(deletionService, accountDeletionService,
            ACTIVE, IDLE);

    @Test
    void runsProjectDeletionsBeforeAccountDeletionsAndReturnsIdleWhenNeitherIsActionable() {
        when(deletionService.completePending()).thenReturn(false);
        when(accountDeletionService.completePending()).thenReturn(false);

        Duration next = loop.review();

        assertThat(next).isEqualTo(IDLE);
        InOrder order = inOrder(deletionService, accountDeletionService);
        order.verify(deletionService).completePending();
        order.verify(accountDeletionService).completePending();
    }

    @Test
    void returnsActiveIntervalWhenEitherPassHasActionableWork() {
        when(deletionService.completePending()).thenReturn(false);
        when(accountDeletionService.completePending()).thenReturn(true);

        assertThat(loop.review()).isEqualTo(ACTIVE);
    }

    @Test
    void isolatesErrorsInProjectDeletionsSoAccountDeletionsStillRunAndRetriesSoon() {
        when(deletionService.completePending()).thenThrow(new RuntimeException("db glitch"));
        when(accountDeletionService.completePending()).thenReturn(false);

        Duration next = loop.review();

        assertThat(next).isEqualTo(ACTIVE);
        verify(accountDeletionService).completePending();
    }

    @Test
    void isolatesErrorsInAccountDeletionsAndRetriesSoon() {
        when(deletionService.completePending()).thenReturn(false);
        when(accountDeletionService.completePending()).thenThrow(new RuntimeException("s3 glitch"));

        assertThat(loop.review()).isEqualTo(ACTIVE);
    }
}
