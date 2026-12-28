package es.codeurjc.infracture.identity.application;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validator;
import java.text.Normalizer;
import java.time.Clock;
import java.util.Locale;
import java.util.Set;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.security.authentication.InsufficientAuthenticationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class UserService {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final Validator validator;
    private final PasswordPolicy passwordPolicy;
    private final AccountExecutionControl executionControl;
    private final AccountMailService accountMailService;
    private final VerificationCodeService verificationCodeService;
    private final Clock clock;

    public UserService(UserRepository userRepository, PasswordEncoder passwordEncoder,
            Validator validator, PasswordPolicy passwordPolicy, AccountExecutionControl executionControl,
            AccountMailService accountMailService, VerificationCodeService verificationCodeService, Clock clock) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.validator = validator;
        this.passwordPolicy = passwordPolicy;
        this.executionControl = executionControl;
        this.accountMailService = accountMailService;
        this.verificationCodeService = verificationCodeService;
        this.clock = clock;
    }

    public record AccountDeactivationResult(User user, AccountExecutionState activeExecution) {
    }

    public User getUserByEmail(String email) {
        return userRepository.findByEmailIgnoreCase(normalizeIdentifier(email))
                .orElseThrow();
    }

    public User getActivePublicUser(String username) {
        String normalized = normalizeIdentifier(username);
        if (normalized == null || normalized.isEmpty()) {
            throw new NotFoundException("User not found");
        }
        return userRepository.findByUsernameIgnoreCaseAndActiveTrue(normalized)
                .orElseThrow(() -> new NotFoundException("User not found"));
    }

    public boolean existsByUsername(String username) {
        return userRepository.existsByUsernameIgnoreCase(normalizeIdentifier(username));
    }

    public boolean existsByEmail(String email) {
        return userRepository.existsByEmailIgnoreCase(normalizeIdentifier(email));
    }

    @Transactional
    public User registerUser(String username, String displayName, String email, String password) {
        User saved = createUser(username, displayName, email, password, UserRole.USER, false);
        String rawCode = verificationCodeService.issueCode(
                saved.getId(), VerificationCodePurpose.EMAIL_VERIFICATION, saved.getEmail());
        accountMailService.queueEmailVerificationCode(saved, rawCode);
        return saved;
    }

    // Used for example accounts seeded at startup: verified immediately without sending email.
    @Transactional
    public User createVerifiedUser(String username, String displayName, String email, String password) {
        return createUser(username, displayName, email, password, UserRole.USER, true);
    }

    @Transactional
    public void initializeAdmin(String username, String displayName, String email, String password) {
        if (!userRepository.existsByRole(UserRole.ADMIN)) {
            createUser(username, displayName, email, password, UserRole.ADMIN, true);
        }
    }

    private User createUser(String username, String displayName, String email, String rawPassword, UserRole role,
            boolean verified) {
        // The entity receives only the hash, once the account and the password are valid.
        User user = new User(normalizeIdentifier(username), null, email == null ? null : email.trim(),
                normalizeDisplayName(displayName), role);
        if (verified) {
            user.markEmailVerified(clock.instant());
        }

        Set<ConstraintViolation<User>> violations = validator.validate(user);
        if (!violations.isEmpty()) {
            throw new ConstraintViolationException(violations);
        }
        String password = passwordPolicy.validate(rawPassword, user.getUsername(),
                user.getEmail(), user.getDisplayName());

        if (existsByUsername(user.getUsername())) {
            throw new UserAlreadyExistsException("Username is already in use");
        }
        if (existsByEmail(user.getEmail())) {
            throw new UserAlreadyExistsException("Email is already in use");
        }

        user.setEncodedPassword(passwordEncoder.encode(password));
        return saveValid(user);
    }

    // A field that is not sent keeps its value, and a blank bio removes it. The sessions stay valid.
    @Transactional
    public User updateProfile(Long userId, String displayName, String username, String bio) {
        User user = lockedUser(userId);
        if (displayName != null) {
            user.setDisplayName(normalizeDisplayName(displayName));
        }
        if (username != null) {
            user.setUsername(normalizeIdentifier(username));
        }
        if (bio != null) {
            user.setBio(bio.isBlank() ? null : Normalizer.normalize(bio.strip(), Normalizer.Form.NFC));
        }
        return saveValid(user);
    }

    // The password is checked first, so a stolen session cannot find out which emails exist.
    @Transactional
    public User changeEmail(Long userId, String email, String currentPassword) {
        User user = requireActiveLockedUser(userId);
        requireCurrentPassword(user, currentPassword);
        String newEmail = email == null ? null : email.trim();
        boolean addressChanged = newEmail == null || !user.getEmail().equalsIgnoreCase(newEmail);
        if (!user.getEmail().equals(newEmail)) {
            user.setEmail(newEmail);
            user.revokeSessions();
        }
        if (addressChanged) {
            user.clearEmailVerification();
        }
        User saved = saveValid(user);
        if (addressChanged) {
            verificationCodeService.cancelAllPending(saved.getId());
        }
        return saved;
    }

    @Transactional
    public User changePassword(Long userId, String currentPassword, String newPassword) {
        User user = requireActiveLockedUser(userId);
        requireCurrentPassword(user, currentPassword);
        String password = passwordPolicy.validate(newPassword, user.getUsername(), user.getEmail(),
                user.getDisplayName());
        user.setEncodedPassword(passwordEncoder.encode(password));
        user.revokeSessions();
        User saved = saveValid(user);
        verificationCodeService.cancelAllPending(saved.getId());
        accountMailService.queuePasswordChangedNotice(saved);
        return saved;
    }

    // Locks the user row and enforces active status so in-flight credential changes, project creation or Run
    // requests racing with deactivation or deletion cannot mint revivable tokens, add projects or reserve runs.
    @Transactional(propagation = Propagation.MANDATORY)
    public User requireActiveLockedUser(Long userId) {
        return userRepository.findWithLockById(userId)
                .filter(User::isActive)
                .orElseThrow(() -> new InsufficientAuthenticationException("Account is inactive"));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public User requireActiveLockedUser(String email) {
        return userRepository.findWithLockByEmailIgnoreCase(normalizeIdentifier(email))
                .filter(User::isActive)
                .orElseThrow(() -> new InsufficientAuthenticationException("Account is inactive"));
    }

    // Locks any non-deleted account (active or inactive) inside an existing transaction so administrative
    // operations follow the global users -> projects -> scenarios -> executions lock order.
    @Transactional(propagation = Propagation.MANDATORY)
    public User lockUser(Long userId) {
        return lockedUser(userId);
    }

    @Transactional
    public AccountDeactivationResult deactivateAccount(Long userId) {
        User user = lockedUser(userId);
        user.deactivate();
        User saved = userRepository.saveAndFlush(user);
        verificationCodeService.cancelAllPending(saved.getId());
        AccountExecutionState activeExecution = executionControl.stopActiveForAccount(saved.getId()).orElse(null);
        return new AccountDeactivationResult(saved, activeExecution);
    }

    @Transactional
    public User reactivateAccount(Long userId) {
        User user = lockedUser(userId);
        user.reactivate();
        return userRepository.saveAndFlush(user);
    }

    public User getUserById(Long userId) {
        return userRepository.findByIdAndDeletionRequestedAtIsNull(userId)
                .orElseThrow(() -> new NotFoundException("User not found"));
    }

    @Transactional(readOnly = true)
    public Page<User> searchAccounts(String query, UserRole role, Boolean active, AdminUserSort sort,
            Pageable pageable) {
        AdminUserSort effectiveSort = sort == null ? AdminUserSort.RECENT : sort;
        Pageable sorted = PageRequest.of(pageable.getPageNumber(), pageable.getPageSize(), effectiveSort.toSort());
        return userRepository.searchAccounts(role, active, toContainsLikePattern(query), sorted);
    }

    public boolean isSessionCurrent(Long userId, int tokenVersion) {
        return userRepository.existsByIdAndActiveTrueAndTokenVersion(userId, tokenVersion);
    }

    // Without the lock, a concurrent save could write back an older token version.
    private User lockedUser(Long userId) {
        return userRepository.findWithLockById(userId)
                .orElseThrow(() -> new NotFoundException("User not found"));
    }

    // Any exception rolls the transaction back, so a rejected change is never stored.
    private User saveValid(User user) {
        Set<ConstraintViolation<User>> violations = validator.validate(user);
        if (!violations.isEmpty()) {
            throw new ConstraintViolationException(violations);
        }
        try {
            return userRepository.saveAndFlush(user);
        } catch (DataIntegrityViolationException exception) {
            String cause = exception.getMostSpecificCause().getMessage();
            if (cause.contains("uk_users_username_normalized")) {
                throw new UserAlreadyExistsException("Username is already in use");
            }
            if (cause.contains("uk_users_email_normalized")) {
                throw new UserAlreadyExistsException("Email is already in use");
            }
            throw exception;
        }
    }

    // Not an authentication error: the session is fine, and the client would try to renew it on a 401.
    private void requireCurrentPassword(User user, String currentPassword) {
        if (currentPassword == null || !passwordEncoder.matches(
                Normalizer.normalize(currentPassword, Normalizer.Form.NFC), user.getEncodedPassword())) {
            throw new InvalidDataException("Current password is incorrect");
        }
    }

    private String normalizeIdentifier(String value) {
        return value == null ? null : value.trim().toLowerCase(Locale.ROOT);
    }

    private String normalizeDisplayName(String value) {
        return value == null ? null : Normalizer.normalize(value.strip(), Normalizer.Form.NFC);
    }

    private String toContainsLikePattern(String query) {
        if (query == null || query.isBlank()) {
            return "";
        }
        String escaped = query.trim().toLowerCase(Locale.ROOT)
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
        return "%" + escaped + "%";
    }
}
