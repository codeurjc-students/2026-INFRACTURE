package es.codeurjc.infracture.project.persistence;

import es.codeurjc.infracture.project.domain.Project;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ProjectRepository extends JpaRepository<Project, Long> {

    @EntityGraph(attributePaths = "owner")
    Page<Project> findAllByOwnerIdOrderByCreatedAtDescIdDesc(Long ownerId, Pageable pageable);

    @EntityGraph(attributePaths = "owner")
    Optional<Project> findByIdAndOwnerId(Long id, Long ownerId);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.visibility = PUBLIC
              AND p.owner.active = true
              AND (:author = '' OR LOWER(p.owner.username) = :author)
            """)
    Page<Project> findAllPublicProjects(@Param("author") String author, Pageable pageable);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.visibility = PUBLIC
              AND p.owner.active = true
              AND (:author = '' OR LOWER(p.owner.username) = :author)
              AND (LOWER(p.name) LIKE :pattern ESCAPE '\\'
                   OR LOWER(COALESCE(p.description, '')) LIKE :pattern ESCAPE '\\')
            """)
    Page<Project> searchPublicProjects(@Param("author") String author, @Param("pattern") String pattern,
            Pageable pageable);

    @EntityGraph(attributePaths = "owner")
    @Query("""
            SELECT p FROM Project p
            WHERE p.id = :id
              AND p.visibility = PUBLIC
              AND p.owner.active = true
            """)
    Optional<Project> findPublicProjectById(@Param("id") Long id);
}
