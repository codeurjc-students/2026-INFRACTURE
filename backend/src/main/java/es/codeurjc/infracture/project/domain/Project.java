package es.codeurjc.infracture.project.domain;

import es.codeurjc.infracture.identity.domain.User;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.validation.constraints.NotBlank;
import java.time.Instant;
import java.util.Objects;
import org.hibernate.validator.constraints.CodePointLength;

@Entity
@Table(name = "projects")
public class Project {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "owner_id", nullable = false, updatable = false)
    private User owner;

    @NotBlank(message = "Project name is required")
    @CodePointLength(max = 30, message = "Project name must contain at most 30 characters")
    private String name;

    @CodePointLength(max = 280, message = "Project description must contain at most 280 characters")
    private String description;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private ProjectVisibility visibility = ProjectVisibility.PRIVATE;

    @Column(name = "published_at")
    private Instant publishedAt;

    @Column(name = "cover_scenario_id")
    private Long coverScenarioId;

    @Column(name = "cover_image_key", length = 255)
    private String coverImageKey;

    // Written only by the query that replaces the pinned projects, so saving a project never moves them.
    @Column(name = "pinned_position", insertable = false, updatable = false)
    private Integer pinnedPosition;

    @Column(name = "deletion_requested_at")
    private Instant deletionRequestedAt;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected Project() {
    }

    public Project(User owner, String name, String description) {
        this.owner = owner;
        this.name = name;
        this.description = description;
    }

    @PrePersist
    void initializeTimestamps() {
        Instant now = Instant.now();
        this.createdAt = now;
        this.updatedAt = now;
    }

    @PreUpdate
    void updateTimestamp() {
        this.updatedAt = Instant.now();
    }

    public void changeDetails(String name, String description) {
        this.name = name;
        this.description = description;
    }

    public void publish(Instant now) {
        Objects.requireNonNull(now, "Published timestamp is required");
        if (this.visibility != ProjectVisibility.PUBLIC) {
            this.visibility = ProjectVisibility.PUBLIC;
            this.publishedAt = now;
        }
    }

    public void makePrivate() {
        this.visibility = ProjectVisibility.PRIVATE;
        this.publishedAt = null;
    }

    // Switching to another scenario retires the old thumbnail immediately so it can never represent the new one.
    // Re-selecting the current scenario keeps its existing cover image until a fresh render succeeds.
    // A null scenario leaves the project without a cover.
    public String selectCoverScenario(Long scenarioId) {
        if (Objects.equals(this.coverScenarioId, scenarioId)) {
            return null;
        }
        String previousKey = this.coverImageKey;
        this.coverScenarioId = scenarioId;
        this.coverImageKey = null;
        return previousKey;
    }

    public String replaceCoverImageKey(String nextKey) {
        if (nextKey != null && this.coverScenarioId == null) {
            throw new IllegalStateException("Cover image requires a selected scenario");
        }
        String previousKey = this.coverImageKey;
        this.coverImageKey = nextKey;
        return previousKey;
    }

    public void requestDeletion(Instant now) {
        if (deletionRequestedAt == null) {
            deletionRequestedAt = now;
        }
    }

    public Long getId() {
        return id;
    }

    public User getOwner() {
        return owner;
    }

    public String getName() {
        return name;
    }

    public String getDescription() {
        return description;
    }

    public ProjectVisibility getVisibility() {
        return visibility;
    }

    public Instant getPublishedAt() {
        return publishedAt;
    }

    public Long getCoverScenarioId() {
        return coverScenarioId;
    }

    public String getCoverImageKey() {
        return coverImageKey;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
