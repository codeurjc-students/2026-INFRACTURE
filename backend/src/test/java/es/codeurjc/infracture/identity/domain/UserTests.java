package es.codeurjc.infracture.identity.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import es.codeurjc.infracture.shared.ConflictException;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

class UserTests {

    @Test
    void protectsAdministratorFromDeactivationAndDeletionWhileAllowingProfileChanges() {
        User admin = new User("admin", "hash", "admin@example.com", "Admin", UserRole.ADMIN);

        assertThatThrownBy(admin::checkCanDeactivateOrDelete)
                .isInstanceOf(ConflictException.class)
                .hasMessage("The administrator cannot be deactivated or deleted");
        assertThatThrownBy(admin::deactivate)
                .isInstanceOf(ConflictException.class)
                .hasMessage("The administrator cannot be deactivated or deleted");
        assertThatThrownBy(() -> admin.requestDeletion(Instant.parse("2026-12-13T10:00:00Z")))
                .isInstanceOf(ConflictException.class)
                .hasMessage("The administrator cannot be deactivated or deleted");
        assertThat(admin.isActive()).isTrue();
        assertThat(admin.getTokenVersion()).isZero();
        assertThat(admin.getDeletionRequestedAt()).isNull();

        admin.setDisplayName("Updated Admin");
        assertThat(admin.getDisplayName()).isEqualTo("Updated Admin");
    }

    @Test
    void permitsDeactivationAndDeletionOfOrdinaryAccounts() {
        User user = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);

        assertThatCode(user::checkCanDeactivateOrDelete).doesNotThrowAnyException();
    }

    @Test
    void deactivatesIdempotentlyRevokingSessionsOnceAndNeverRevivesOldVersionOnReactivation() {
        User user = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);

        user.deactivate();
        assertThat(user.isActive()).isFalse();
        assertThat(user.getTokenVersion()).isEqualTo(1);

        user.deactivate();
        assertThat(user.isActive()).isFalse();
        assertThat(user.getTokenVersion()).isEqualTo(1);

        user.reactivate();
        assertThat(user.isActive()).isTrue();
        assertThat(user.getTokenVersion()).isEqualTo(1);
    }

    @Test
    void requestsDeletionIdempotentlyRevokingSessionsOnceAndClearingPreviousError() {
        User user = new User("alice", "hash", "alice@example.com", "Alice", UserRole.USER);
        Instant first = Instant.parse("2026-12-13T10:00:00Z");
        Instant second = Instant.parse("2026-12-13T10:05:00Z");

        user.requestDeletion(first);
        assertThat(user.isActive()).isFalse();
        assertThat(user.getTokenVersion()).isEqualTo(1);
        assertThat(user.getDeletionRequestedAt()).isEqualTo(first);
        assertThat(user.getDeletionError()).isNull();

        ReflectionTestUtils.setField(user, "deletionError", "temporary error");
        user.requestDeletion(second);
        assertThat(user.getTokenVersion()).isEqualTo(1);
        assertThat(user.getDeletionRequestedAt()).isEqualTo(first);
        assertThat(user.getDeletionError()).isNull();
    }
}
