package es.codeurjc.infracture.project.domain;

import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.shared.ConflictException;
import es.codeurjc.infracture.shared.InvalidDataException;
import jakarta.persistence.CascadeType;
import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OrderBy;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.validation.constraints.NotBlank;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.hibernate.validator.constraints.CodePointLength;

@Entity
@Table(name = "scenarios")
public class Scenario {

    private static final int INITIAL_REVISION = 1;
    private static final int MAX_COMPONENTS = 50;
    private static final int MAX_CONNECTIONS = 200;
    private static final int MAX_NAME_LENGTH = 30;
    private static final int MAX_PROFILE_LENGTH = 50;
    private static final int MAX_PORT_LENGTH = 50;

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "project_id", nullable = false, updatable = false)
    private Project project;

    @NotBlank(message = "Scenario name is required")
    @CodePointLength(max = 30, message = "Scenario name must contain at most 30 characters")
    private String name;

    @CodePointLength(max = 280, message = "Scenario description must contain at most 280 characters")
    private String description;

    @Column(nullable = false)
    private int revision;

    @Column(name = "deletion_requested_at")
    private Instant deletionRequestedAt;

    @Column(name = "deletion_error")
    private String deletionError;

    @Column(name = "retired_cover_key")
    private String retiredCoverKey;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @OneToMany(mappedBy = "scenario", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("id")
    private List<Component> components = new ArrayList<>();

    @ElementCollection
    @CollectionTable(name = "connections", joinColumns = @JoinColumn(name = "scenario_id"))
    private List<Connection> connections = new ArrayList<>();

    // At most one row. As a collection, each save replaces it the same way it replaces the connections.
    @ElementCollection
    @CollectionTable(name = "scenario_workload", joinColumns = @JoinColumn(name = "scenario_id"))
    private List<Workload> workload = new ArrayList<>();

    protected Scenario() {
    }

    public Scenario(Project project, String name, String description) {
        this.project = project;
        this.name = name;
        this.description = description;
        this.revision = INITIAL_REVISION;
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

    public void requestDeletion(Instant now) {
        if (deletionRequestedAt == null) {
            deletionRequestedAt = now;
        }
        deletionError = null;
    }

    public void retireCover(String imageKey) {
        this.retiredCoverKey = imageKey;
    }

    // A null workload means the scenario has none.
    public void replaceGraph(int expectedRevision, List<ComponentDraft> drafts, List<Connection> connections,
            Workload workload, Map<String, ComponentTemplate> templates) {
        if (expectedRevision != revision) {
            throw new ConflictException(
                    "The scenario was saved after revision %d. Reload it to continue from revision %d."
                            .formatted(expectedRevision, revision));
        }
        if (drafts.size() > MAX_COMPONENTS) {
            throw new InvalidDataException("A scenario can have at most " + MAX_COMPONENTS + " components");
        }
        if (connections.size() > MAX_CONNECTIONS) {
            throw new InvalidDataException("A scenario can have at most " + MAX_CONNECTIONS + " connections");
        }
        Set<UUID> keys = new HashSet<>();
        for (ComponentDraft draft : drafts) {
            if (draft.key() != null && !keys.add(draft.key())) {
                throw new InvalidDataException("Component " + draft.key() + " appears more than once");
            }
        }
        Map<UUID, Component> saved = components.stream()
                .collect(Collectors.toMap(Component::getKey, Function.identity()));
        List<String> problems = new ArrayList<>();
        List<Component> next = new ArrayList<>();
        for (ComponentDraft draft : drafts) {
            Component component = resolve(draft, saved.get(draft.key()), templates, problems);
            if (component != null) {
                next.add(component);
            }
        }
        checkConnections(drafts, connections, problems);
        checkWorkload(drafts, workload, problems);
        if (!problems.isEmpty()) {
            throw new InvalidDataException(String.join("; ", problems));
        }
        for (int index = 0; index < drafts.size(); index++) {
            next.get(index).update(drafts.get(index));
        }
        components.retainAll(next);
        next.stream().filter(component -> !components.contains(component)).forEach(components::add);
        this.connections.clear();
        this.connections.addAll(connections);
        this.workload.clear();
        if (workload != null) {
            this.workload.add(workload);
        }
        revision++;
    }

    private Component resolve(ComponentDraft draft, Component existing, Map<String, ComponentTemplate> templates,
            List<String> problems) {
        String name = draft.name();
        String label = "Component " + (name == null || name.isBlank() ? draft.key() : name) + ": ";
        int before = problems.size();
        if (draft.key() == null) {
            problems.add(label + "key is required");
        }
        if (name == null || name.isBlank()) {
            problems.add(label + "name is required");
        } else if (name.codePointCount(0, name.length()) > MAX_NAME_LENGTH) {
            problems.add(label + "name must contain at most " + MAX_NAME_LENGTH + " characters");
        }
        String profile = draft.configuration().profile();
        if (profile != null && profile.codePointCount(0, profile.length()) > MAX_PROFILE_LENGTH) {
            problems.add(label + "profile must contain at most " + MAX_PROFILE_LENGTH + " characters");
        }
        Component component = existing;
        if (existing != null) {
            if (!existing.getTemplateKey().equals(draft.templateKey())) {
                problems.add(label + "template cannot change from %s to %s"
                        .formatted(existing.getTemplateKey(), draft.templateKey()));
            }
        } else {
            ComponentTemplate template = templates.get(draft.templateKey());
            if (template == null || !template.isEnabled()) {
                problems.add(label + "unknown or disabled template " + draft.templateKey());
            } else {
                component = new Component(this, draft.key(), template.getKey(), template.getType());
            }
        }
        return problems.size() == before ? component : null;
    }

    // A connection may break its contract (it is reported later), but both ends must be nodes of this graph.
    private static void checkConnections(List<ComponentDraft> drafts, List<Connection> connections,
            List<String> problems) {
        Map<UUID, String> names = new HashMap<>();
        drafts.stream().filter(draft -> draft.key() != null).forEach(draft -> names.put(draft.key(), draft.name()));
        Set<Connection> seen = new HashSet<>();
        for (Connection connection : connections) {
            String port = connection.port();
            String label = "Connection %s.%s → %s: ".formatted(names.getOrDefault(connection.sourceKey(),
                    String.valueOf(connection.sourceKey())), port,
                    names.getOrDefault(connection.targetKey(),
                            String.valueOf(connection.targetKey())));
            if (!names.containsKey(connection.sourceKey())) {
                problems.add(label + "source is not a node of this scenario");
            }
            if (!names.containsKey(connection.targetKey())) {
                problems.add(label + "target is not a node of this scenario");
            }
            if (port == null || port.isBlank()) {
                problems.add(label + "port is required");
            } else if (port.codePointCount(0, port.length()) > MAX_PORT_LENGTH) {
                problems.add(label + "port must contain at most " + MAX_PORT_LENGTH + " characters");
            }
            if (!seen.add(connection)) {
                problems.add(label + "appears more than once");
            }
        }
    }

    // A load may break its contract or have no target (both are reported later), but a target must be a node
    // of this graph.
    private static void checkWorkload(List<ComponentDraft> drafts, Workload workload, List<String> problems) {
        if (workload == null) {
            return;
        }
        UUID target = workload.targetKey();
        if (target != null && drafts.stream().noneMatch(draft -> target.equals(draft.key()))) {
            problems.add("Workload: target is not a node of this scenario");
        }
        String profile = workload.profile();
        if (profile != null && profile.codePointCount(0, profile.length()) > MAX_PROFILE_LENGTH) {
            problems.add("Workload: profile must contain at most " + MAX_PROFILE_LENGTH + " characters");
        }
    }

    public List<Component> getComponents() {
        return Collections.unmodifiableList(components);
    }

    public List<Connection> getConnections() {
        return Collections.unmodifiableList(connections);
    }

    // The connections that leave one node, in saved order.
    public List<Connection> connectionsFrom(UUID key) {
        List<Connection> outgoing = new ArrayList<>();
        for (Connection connection : connections) {
            if (connection.sourceKey().equals(key)) {
                outgoing.add(connection);
            }
        }
        return outgoing;
    }

    public Optional<Workload> getWorkload() {
        return workload.stream().findFirst();
    }

    public Long getId() {
        return id;
    }

    public String getDeletionError() {
        return deletionError;
    }

    public String getRetiredCoverKey() {
        return retiredCoverKey;
    }

    public Project getProject() {
        return project;
    }

    public String getName() {
        return name;
    }

    public String getDescription() {
        return description;
    }

    public int getRevision() {
        return revision;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
