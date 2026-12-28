package es.codeurjc.infracture.identity.persistence;

import es.codeurjc.infracture.identity.domain.AccountVerificationCode;
import es.codeurjc.infracture.identity.domain.VerificationCodePurpose;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface AccountVerificationCodeRepository extends JpaRepository<AccountVerificationCode, Long> {

    Optional<AccountVerificationCode> findFirstByUserIdAndPurposeAndConsumedAtIsNullAndCancelledAtIsNull(
            Long userId, VerificationCodePurpose purpose);

    List<AccountVerificationCode> findAllByUserIdAndConsumedAtIsNullAndCancelledAtIsNull(Long userId);

    List<AccountVerificationCode> findByUserIdAndPurposeAndCreatedAtAfterOrderByCreatedAtAsc(
            Long userId, VerificationCodePurpose purpose, Instant cutoff);

    @Modifying
    @Query("""
            DELETE FROM AccountVerificationCode c
            WHERE c.userId = :userId
              AND c.createdAt < :windowCutoff
              AND (c.expiresAt <= :now OR c.consumedAt IS NOT NULL OR c.cancelledAt IS NOT NULL)
            """)
    int deleteStaleForUser(@Param("userId") Long userId,
            @Param("windowCutoff") Instant windowCutoff,
            @Param("now") Instant now);
}
