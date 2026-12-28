package es.codeurjc.infracture.identity.application;

import es.codeurjc.infracture.identity.application.AccountProjectControl.OwnerDeletionSummary;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import java.text.Normalizer;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

// Deletes accounts in two steps (ADR 0034). The request hides and deactivates the account, marks all of its
// projects and scenarios for deletion, and stops any active experiment. The scheduled step removes the
// avatar objects and the user row once no owned projects remain. Everything needed to recover lives in the
// marked rows, so failures and restarts continue without resuming experiments.
@Service
public class AccountDeletionService {

    static final String INCOMPLETE = "Some of its data could not be removed. It is retried automatically.";
    private static final String AVATAR_PREFIX = "avatars/";
    private static final Logger log = LoggerFactory.getLogger(AccountDeletionService.class);

    private final UserRepository userRepository;
    private final AccountProjectControl projectControl;
    private final AccountExecutionControl executionControl;
    private final VerificationCodeService verificationCodeService;
    private final PasswordEncoder passwordEncoder;
    private final ObjectStorage storage;
    private final Clock clock;
    private final TransactionTemplate transactions;

    public AccountDeletionService(UserRepository userRepository, AccountProjectControl projectControl,
            AccountExecutionControl executionControl, VerificationCodeService verificationCodeService,
            PasswordEncoder passwordEncoder, ObjectStorage storage, Clock clock,
            PlatformTransactionManager transactionManager) {
        this.userRepository = userRepository;
        this.projectControl = projectControl;
        this.executionControl = executionControl;
        this.verificationCodeService = verificationCodeService;
        this.passwordEncoder = passwordEncoder;
        this.storage = storage;
        this.clock = clock;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    // Locks users -> projects (id asc) -> scenarios (id asc) -> executions, the global lock order.
    @Transactional
    public void requestAccountDeletion(Long userId) {
        User user = userRepository.findForDeletion(userId)
                .orElseThrow(() -> new NotFoundException("User not found"));
        markAccountForDeletion(user);
    }

    // Self-deletion requires the current password, protects the sole administrator and uses the same pipeline.
    @Transactional
    public void requestOwnAccountDeletion(Long userId, String currentPassword) {
        User user = userRepository.findWithLockById(userId)
                .filter(User::isActive)
                .orElseThrow(() -> new InsufficientAuthenticationException("Account is inactive"));
        user.checkCanDeactivateOrDelete();
        if (currentPassword == null || !passwordEncoder.matches(
                Normalizer.normalize(currentPassword, Normalizer.Form.NFC), user.getEncodedPassword())) {
            throw new InvalidDataException("Current password is incorrect");
        }
        markAccountForDeletion(user);
    }

    private void markAccountForDeletion(User user) {
        Instant now = clock.instant();
        user.requestDeletion(now);
        verificationCodeService.cancelAllPending(user.getId());
        projectControl.requestDeletionForOwner(user.getId(), now);
        executionControl.stopActiveForAccount(user.getId());
    }

    @Transactional(readOnly = true)
    public List<PendingAccountDeletion> getPendingDeletions() {
        List<User> pending = userRepository.findAllByDeletionRequestedAtIsNotNullOrderByDeletionRequestedAtAscIdAsc();
        if (pending.isEmpty()) {
            return List.of();
        }
        List<Long> ownerIds = pending.stream().map(User::getId).toList();
        Map<Long, OwnerDeletionSummary> summaries = projectControl.pendingDeletionSummaries(ownerIds);
        AccountExecutionState activeExecution = executionControl.activeExecution().orElse(null);
        return pending.stream().map(user -> toPending(user, summaries, activeExecution)).toList();
    }

    @Scheduled(fixedDelay = 2000)
    public void completePending() {
        List<User> pending = userRepository.findAllByDeletionRequestedAtIsNotNullOrderByDeletionRequestedAtAscIdAsc();
        if (pending.isEmpty()) {
            return;
        }
        Map<Long, OwnerDeletionSummary> summaries = projectControl.pendingDeletionSummaries(
                pending.stream().map(User::getId).toList());
        for (User user : pending) {
            complete(user, summaries.getOrDefault(user.getId(), new OwnerDeletionSummary(0L, null)));
        }
    }

    private void complete(User user, OwnerDeletionSummary summary) {
        if (summary.remainingProjects() > 0) {
            return;
        }
        Long id = user.getId();
        try {
            deleteAvatarObjects(id);
            transactions.executeWithoutResult(status -> userRepository.deleteRow(id));
        } catch (RuntimeException exception) {
            if (!INCOMPLETE.equals(user.getDeletionError())) {
                log.warn("The deletion of account {} did not finish; it is retried", id, exception);
                userRepository.recordDeletionError(id, INCOMPLETE);
            }
        }
    }

    // Sweeps every object under avatars/{userId}/ (trailing slash prevents matching user 12 for user 1)
    // so previously replaced avatars that failed quiet cleanup are also gone before completion.
    private void deleteAvatarObjects(Long userId) {
        for (String key : storage.keys(AVATAR_PREFIX + userId + "/")) {
            storage.delete(key);
        }
    }

    private static PendingAccountDeletion toPending(User user, Map<Long, OwnerDeletionSummary> summaries,
            AccountExecutionState activeExecution) {
        AccountExecutionState ownedExecution = activeExecution != null && user.getId().equals(activeExecution.ownerId())
                ? activeExecution
                : null;
        OwnerDeletionSummary summary = summaries.getOrDefault(user.getId(), new OwnerDeletionSummary(0L, null));
        String error = resolveError(ownedExecution, summary, user.getDeletionError());
        return new PendingAccountDeletion(user.getId(), user.getUsername(), user.getDisplayName(),
                user.getDeletionRequestedAt(), summary.remainingProjects(), error, ownedExecution);
    }

    private static String resolveError(AccountExecutionState ownedExecution, OwnerDeletionSummary summary,
            String userError) {
        if (ownedExecution != null && ownedExecution.cleanupRetryNeeded()) {
            return ownedExecution.cleanupError();
        }
        if (summary.error() != null) {
            return summary.error();
        }
        return userError;
    }
}
