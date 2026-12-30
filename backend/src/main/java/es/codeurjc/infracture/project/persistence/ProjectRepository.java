package es.codeurjc.infracture.project.persistence;

import es.codeurjc.infracture.project.domain.AdminPendingProjectDeletion;
import es.codeurjc.infracture.project.domain.PendingDeletion;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

// The owner, public and admin queries hide a project being deleted. Internal lookups by id alone (such as
// findWithLockById, findOwnerIdById and findForDeletion) do not.
public interface ProjectRepository extends JpaRepository<Project, Long> {

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.owner.id = :ownerId AND p.deletionRequestedAt IS NULL
            ORDER BY p.createdAt DESC, p.id DESC
            """)
    Page<Project> findAllByOwnerIdOrderByCreatedAtDescIdDesc(@Param("ownerId") Long ownerId, Pageable pageable);

    @EntityGraph(attributePaths = "owner")
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.owner.id = :ownerId AND p.deletionRequestedAt IS NULL")
    Optional<Project> findByIdAndOwnerId(@Param("id") Long id, @Param("ownerId") Long ownerId);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.owner.id = :ownerId AND p.pinnedPosition IS NOT NULL
                AND p.visibility = es.codeurjc.infracture.project.domain.ProjectVisibility.PUBLIC
                AND p.deletionRequestedAt IS NULL
            ORDER BY p.pinnedPosition
            """)
    List<Project> findPinned(@Param("ownerId") Long ownerId);

    @Query("""
            SELECT COUNT(p) FROM Project p
            WHERE p.id IN :ids AND p.owner.id = :ownerId
                AND p.visibility = es.codeurjc.infracture.project.domain.ProjectVisibility.PUBLIC
                AND p.deletionRequestedAt IS NULL
            """)
    long countOwnPublic(@Param("ids") Collection<Long> ids, @Param("ownerId") Long ownerId);

    // It also frees the place of a project that is being deleted. Pinning is not a change of the project, so
    // these three leave its updated_at alone.
    @Modifying
    @Query("UPDATE Project p SET p.pinnedPosition = NULL WHERE p.owner.id = :ownerId AND p.pinnedPosition IS NOT NULL")
    void unpinAll(@Param("ownerId") Long ownerId);

    @Modifying
    @Query("UPDATE Project p SET p.pinnedPosition = NULL WHERE p.id = :id")
    void unpin(@Param("id") Long id);

    @Modifying
    @Query("UPDATE Project p SET p.pinnedPosition = :position WHERE p.id = :id")
    void pin(@Param("id") Long id, @Param("position") int position);

    // Project mutations lock only the projects row (no owner join, so PostgreSQL never locks users).
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.owner.id = :ownerId AND p.deletionRequestedAt IS NULL")
    Optional<Project> findWithLockByIdAndOwnerId(@Param("id") Long id, @Param("ownerId") Long ownerId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Project> findWithLockById(Long id);

    // Scalar lookup so callers can acquire users -> projects lock order without loading a stale Project entity.
    @Query("SELECT p.owner.id FROM Project p WHERE p.id = :id")
    Optional<Long> findOwnerIdById(@Param("id") Long id);

    // Locks only the projects row (no owner join, so PostgreSQL never locks users) and hides deleting projects.
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.deletionRequestedAt IS NULL")
    Optional<Project> findWithLockByIdAndDeletionRequestedAtIsNull(@Param("id") Long id);

    // Locks only the projects row in shared mode so concurrent stars run in parallel while waiting on
    // visibility changes or deletion requests.
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.deletionRequestedAt IS NULL")
    Optional<Project> findWithShareLockById(@Param("id") Long id);

    // No owner join: the lazy owner is read when it is needed, so its active state is current.
    Optional<Project> findByIdAndDeletionRequestedAtIsNull(Long id);

    @EntityGraph(attributePaths = "owner")
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.deletionRequestedAt IS NULL")
    Optional<Project> findAdminProjectById(@Param("id") Long id);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.deletionRequestedAt IS NULL
              AND (:visibility IS NULL OR p.visibility = :visibility)
              AND (:pattern = ''
                   OR LOWER(p.name) LIKE :pattern ESCAPE '\\'
                   OR LOWER(COALESCE(p.description, '')) LIKE :pattern ESCAPE '\\'
                   OR LOWER(p.owner.username) LIKE :pattern ESCAPE '\\'
                   OR LOWER(p.owner.displayName) LIKE :pattern ESCAPE '\\')
            """)
    Page<Project> searchAdminProjects(@Param("visibility") ProjectVisibility visibility,
            @Param("pattern") String pattern, Pageable pageable);

    @Query("""
            SELECT new es.codeurjc.infracture.project.domain.AdminPendingProjectDeletion(
                p.id, p.name, p.owner.username,
                (SELECT MIN(s.deletionError) FROM Scenario s WHERE s.project = p))
            FROM Project p
            WHERE p.deletionRequestedAt IS NOT NULL
              AND p.owner.deletionRequestedAt IS NULL
            ORDER BY p.deletionRequestedAt, p.id
            """)
    List<AdminPendingProjectDeletion> findAdminPendingDeletions();

    interface OwnerDeletionRow {
        Long getOwnerId();

        long getRemainingProjects();

        String getError();
    }

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM Project p WHERE p.id = :id AND p.owner.id = :ownerId")
    Optional<Project> findForDeletion(@Param("id") Long id, @Param("ownerId") Long ownerId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM Project p WHERE p.owner.id = :ownerId ORDER BY p.id")
    List<Project> findAllForDeletionByOwnerId(@Param("ownerId") Long ownerId);

    @Query("""
            SELECT p.owner.id AS ownerId,
                   COUNT(DISTINCT p.id) AS remainingProjects,
                   MIN(s.deletionError) AS error
            FROM Project p
            LEFT JOIN Scenario s ON s.project = p
            WHERE p.owner.id IN :ownerIds
            GROUP BY p.owner.id
            """)
    List<OwnerDeletionRow> findOwnerDeletionSummaries(@Param("ownerIds") Collection<Long> ownerIds);

    @Query("""
            SELECT new es.codeurjc.infracture.project.domain.PendingDeletion(p.id, p.name,
                (SELECT MIN(s.deletionError) FROM Scenario s WHERE s.project = p))
            FROM Project p
            WHERE p.owner.id = :ownerId AND p.deletionRequestedAt IS NOT NULL
            ORDER BY p.deletionRequestedAt, p.id
            """)
    List<PendingDeletion> findPendingDeletions(@Param("ownerId") Long ownerId);

    @Transactional
    @Modifying
    @Query(value = """
            DELETE FROM projects
            WHERE id IN (
                SELECT p.id FROM projects p
                WHERE p.deletion_requested_at IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM scenarios s WHERE s.project_id = p.id)
                ORDER BY p.id
                FOR UPDATE
            )
            """, nativeQuery = true)
    void deletePendingWithoutScenarios();

    @Modifying
    @Query("""
            UPDATE Project p
            SET p.coverScenarioId = :scenarioId
            WHERE p.id = :projectId
              AND p.coverScenarioId IS NULL
            """)
    int selectCoverScenarioIfMissing(@Param("projectId") Long projectId, @Param("scenarioId") Long scenarioId);

    @Query("""
            SELECT p FROM Project p
            WHERE p.id IN :ids
              AND p.coverScenarioId IS NOT NULL
              AND p.coverImageKey IS NULL
              AND p.deletionRequestedAt IS NULL
            """)
    List<Project> findAllMissingCoverImage(@Param("ids") Collection<Long> ids);

    @Query("""
            SELECT p FROM Project p
            WHERE p.coverScenarioId IS NOT NULL
              AND p.coverImageKey IS NOT NULL
              AND p.coverImageKey NOT LIKE :pattern
              AND p.deletionRequestedAt IS NULL
            """)
    List<Project> findAllWithCoverImageNotLike(@Param("pattern") String pattern);

    @Query("SELECT p.coverImageKey FROM Project p WHERE p.coverImageKey IS NOT NULL")
    Set<String> findCoverImageKeys();

    interface PublicProjectRow {
        Long getProjectId();

        Long getScenarioId();

        String getScenarioName();
    }

    interface ProjectStarCountRow {
        Long getProjectId();

        long getStarCount();

        long getRecentStarCount();
    }

    interface ProjectStarDayRow {
        LocalDate getStarDate();

        long getStarCount();

        long getRecentStarCount();
    }

    String ACTIVE_STAR_COUNT = """
            (SELECT COUNT(*)
             FROM project_stars ps_cnt
             JOIN users su ON su.id = ps_cnt.user_id AND su.active
             WHERE ps_cnt.project_id = p.id)
            """;

    String ACTIVE_RECENT_STAR_COUNT = """
            (SELECT COUNT(*)
             FROM project_stars ps_recent
             JOIN users su ON su.id = ps_recent.user_id AND su.active
             WHERE ps_recent.project_id = p.id
               AND ps_recent.created_at >= :recentSince)
            """;

    String SHOWN_SCENARIO_LATERAL = """
            CROSS JOIN LATERAL (
                SELECT LOWER(p.name) LIKE :pattern ESCAPE '\\'
                    OR LOWER(COALESCE(p.description, '')) LIKE :pattern ESCAPE '\\' AS matches
            ) project_text
            LEFT JOIN LATERAL (
                SELECT s.id, s.name, EXISTS (SELECT 1 FROM components c WHERE c.scenario_id = s.id) AS drawn
                FROM scenarios s
                WHERE s.project_id = p.id AND s.deletion_requested_at IS NULL
                  AND (:pattern = '' OR project_text.matches OR LOWER(s.name) LIKE :pattern ESCAPE '\\')
                  AND NOT EXISTS (
                      SELECT 1 FROM unnest(string_to_array(:blocks, ',')) AS needed (type)
                      GROUP BY needed.type
                      HAVING COUNT(*) > (
                          SELECT COUNT(*) FROM components c WHERE c.scenario_id = s.id AND c.type = needed.type))
                ORDER BY drawn DESC, LOWER(s.name) LIKE :pattern ESCAPE '\\' DESC, s.id = p.cover_scenario_id DESC, s.id
                LIMIT 1
            ) shown ON TRUE
            """;

    // The published projects anyone can list, each with the scenario to show for it. That one has every block (a
    // repeated block asks for that many) and, unless the project itself matches the text, the text in its name.
    // Among several, first the drawn ones, then the ones named like the text, then the cover, then the oldest.
    String PUBLIC_PROJECTS = """
            FROM projects p
            JOIN users u ON u.id = p.owner_id AND u.active
            """ + SHOWN_SCENARIO_LATERAL + """
            WHERE p.visibility = 'PUBLIC' AND p.deletion_requested_at IS NULL
              AND (:author = '' OR LOWER(u.username) = :author)
              AND (:followerId = 0 OR EXISTS (
                  SELECT 1 FROM user_follows uf
                  WHERE uf.follower_id = :followerId AND uf.followed_id = p.owner_id
              ))
              AND CASE
                  WHEN :blocks <> '' THEN shown.id IS NOT NULL
                  WHEN :pattern <> '' THEN project_text.matches OR shown.id IS NOT NULL
                  -- A project with nothing drawn only shows to whoever looks for it.
                  ELSE :author <> '' OR shown.drawn
              END
            """;

    // Public projects starred by an account, including those with nothing drawn so they can always be found.
    String STARRED_PROJECTS = """
            FROM project_stars ps
            JOIN projects p ON p.id = ps.project_id
            JOIN users u ON u.id = p.owner_id AND u.active
            """ + SHOWN_SCENARIO_LATERAL + """
            WHERE ps.user_id = :userId
              AND p.visibility = 'PUBLIC' AND p.deletion_requested_at IS NULL
              AND (:pattern = '' OR project_text.matches OR shown.id IS NOT NULL)
            """;

    // Needs an unsorted Pageable: the order comes in sort.
    @Query(value = """
            SELECT p.id AS "projectId", shown.id AS "scenarioId", shown.name AS "scenarioName"
            """ + PUBLIC_PROJECTS + """
            ORDER BY
                CASE WHEN :sort = 'NAME' THEN LOWER(p.name) END,
                CASE WHEN :sort = 'NAME' THEN p.id END,
                CASE WHEN :sort = 'TRENDING' THEN
            """ + ACTIVE_RECENT_STAR_COUNT + """
                END DESC,
                CASE WHEN :sort IN ('STARS', 'TRENDING') THEN
            """ + ACTIVE_STAR_COUNT + """
                END DESC,
                CASE WHEN :sort IN ('STARS', 'TRENDING') THEN p.published_at END DESC,
                CASE WHEN :sort = 'LOAD' THEN (
                    SELECT CAST(w.parameters ->> 'requestsPerSecond' AS INTEGER)
                    FROM scenario_workload w WHERE w.scenario_id = shown.id) END DESC NULLS LAST,
                CASE WHEN :sort = 'RECENT' THEN p.published_at END DESC,
                p.id DESC
            """, countQuery = "SELECT COUNT(*) " + PUBLIC_PROJECTS, nativeQuery = true)
    Page<PublicProjectRow> searchPublicProjects(@Param("author") String author, @Param("pattern") String pattern,
            @Param("blocks") String blocks, @Param("followerId") long followerId, @Param("sort") String sort,
            @Param("recentSince") Instant recentSince, Pageable pageable);

    default Page<PublicProjectRow> searchPublicProjects(String author, String pattern, String blocks,
            long followerId, String sort, Pageable pageable) {
        if ("TRENDING".equals(sort)) {
            throw new IllegalArgumentException("TRENDING sort requires a recentSince timestamp");
        }
        return searchPublicProjects(author, pattern, blocks, followerId, sort, Instant.EPOCH, pageable);
    }

    @Query(value = """
            SELECT p.id AS "projectId", shown.id AS "scenarioId", shown.name AS "scenarioName"
            """ + STARRED_PROJECTS + """
            ORDER BY
                CASE WHEN :sort = 'NAME' THEN LOWER(p.name) END,
                CASE WHEN :sort = 'NAME' THEN p.id END,
                CASE WHEN :sort = 'STARS' THEN
            """ + ACTIVE_STAR_COUNT + """
                END DESC,
                CASE WHEN :sort = 'STARS' THEN p.published_at END DESC,
                CASE WHEN :sort = 'STARRED' THEN ps.created_at END DESC,
                p.id DESC
            """, countQuery = "SELECT COUNT(*) " + STARRED_PROJECTS, nativeQuery = true)
    Page<PublicProjectRow> searchStarredProjects(@Param("userId") Long userId, @Param("pattern") String pattern,
            @Param("blocks") String blocks, @Param("sort") String sort, Pageable pageable);

    @Modifying
    @Query(value = """
            INSERT INTO project_stars (user_id, project_id, created_at)
            VALUES (:userId, :projectId, :createdAt)
            ON CONFLICT (user_id, project_id) DO NOTHING
            """, nativeQuery = true)
    int insertStarIfAbsent(@Param("userId") Long userId, @Param("projectId") Long projectId,
            @Param("createdAt") Instant createdAt);

    @Modifying
    @Query(value = "DELETE FROM project_stars WHERE user_id = :userId AND project_id = :projectId", nativeQuery = true)
    int deleteStar(@Param("userId") Long userId, @Param("projectId") Long projectId);

    @Query(value = """
            SELECT EXISTS (
                SELECT 1 FROM project_stars
                WHERE user_id = :userId AND project_id = :projectId
            )
            """, nativeQuery = true)
    boolean hasStar(@Param("userId") Long userId, @Param("projectId") Long projectId);

    @Query(value = """
            SELECT COUNT(*)
            FROM project_stars ps
            JOIN users u ON u.id = ps.user_id AND u.active
            WHERE ps.project_id = :projectId
            """, nativeQuery = true)
    long countActiveStars(@Param("projectId") Long projectId);

    @Query(value = """
            SELECT ps.project_id AS "projectId",
                   COUNT(*) AS "starCount",
                   COUNT(*) FILTER (WHERE ps.created_at >= :recentSince) AS "recentStarCount"
            FROM project_stars ps
            JOIN users u ON u.id = ps.user_id AND u.active
            WHERE ps.project_id IN (:projectIds)
            GROUP BY ps.project_id
            """, nativeQuery = true)
    List<ProjectStarCountRow> countActiveStarsByProjectIds(@Param("projectIds") Collection<Long> projectIds,
            @Param("recentSince") Instant recentSince);

    @Query(value = """
            SELECT CAST(ps.created_at AT TIME ZONE 'UTC' AS DATE) AS "starDate",
                   COUNT(*) AS "starCount",
                   COUNT(*) FILTER (WHERE ps.created_at >= :recentSince) AS "recentStarCount"
            FROM project_stars ps
            JOIN users u ON u.id = ps.user_id AND u.active
            WHERE ps.project_id = :projectId
            GROUP BY 1
            ORDER BY 1
            """, nativeQuery = true)
    List<ProjectStarDayRow> countActiveStarsByUtcDay(@Param("projectId") Long projectId,
            @Param("recentSince") Instant recentSince);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.id IN :ids
              AND p.visibility = PUBLIC
              AND p.owner.active = true
              AND p.deletionRequestedAt IS NULL
            """)
    List<Project> findPublicProjectsByIds(@Param("ids") Collection<Long> ids);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.id = :id
              AND p.visibility = PUBLIC
              AND p.owner.active = true
              AND p.deletionRequestedAt IS NULL
            """)
    Optional<Project> findPublicProjectById(@Param("id") Long id);
}
