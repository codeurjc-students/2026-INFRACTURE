package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.project.application.ProjectCoverRenderer.CoverEdge;
import es.codeurjc.infracture.project.application.ProjectCoverRenderer.CoverLoad;
import es.codeurjc.infracture.project.application.ProjectCoverRenderer.CoverNode;
import es.codeurjc.infracture.project.application.ProjectCoverRenderer.Graph;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import es.codeurjc.infracture.shared.InvalidDataException;
import es.codeurjc.infracture.shared.NotFoundException;
import es.codeurjc.infracture.shared.storage.ObjectStorage;
import es.codeurjc.infracture.shared.storage.ObjectStorage.StoredObject;
import es.codeurjc.infracture.shared.storage.StorageUnavailableException;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class ProjectCoverService implements SmartInitializingSingleton {

    private static final Logger log = LoggerFactory.getLogger(ProjectCoverService.class);
    private static final String PREFIX = "covers/";
    // The style covers are drawn in, kept in their key. Raise it when the drawing changes and the next startup
    // draws the older ones again.
    private static final int STYLE = 4;
    private static final String CONTENT_TYPE = "image/svg+xml";

    private final ProjectRepository projectRepository;
    private final ScenarioRepository scenarioRepository;
    private final ProjectService projectService;
    private final ObjectStorage storage;
    private final ProjectCoverRenderer renderer;
    private final TransactionTemplate transactions;
    private final TransactionTemplate readTransactions;

    public ProjectCoverService(
            ProjectRepository projectRepository,
            ScenarioRepository scenarioRepository,
            ProjectService projectService,
            ObjectStorage storage,
            ProjectCoverRenderer renderer,
            PlatformTransactionManager transactionManager) {
        this.projectRepository = projectRepository;
        this.scenarioRepository = scenarioRepository;
        this.projectService = projectService;
        this.storage = storage;
        this.renderer = renderer;
        this.transactions = new TransactionTemplate(transactionManager);
        this.readTransactions = new TransactionTemplate(transactionManager);
        this.readTransactions.setReadOnly(true);
    }

    public record CoverImage(String version, StoredObject image) {
    }

    private record CoverSnapshot(Long projectId, Long scenarioId, int revision, Graph graph) {
    }

    public Project selectCoverScenario(String ownerEmail, Long projectId, Long scenarioId) {
        if (scenarioId == null) {
            throw new InvalidDataException("Cover scenario id is required");
        }
        String retiredKey = transactions.execute(status -> {
            Project project = projectService.lockOwnProject(ownerEmail, projectId);
            scenarioRepository.findByIdAndProjectId(scenarioId, project.getId())
                    .orElseThrow(() -> new NotFoundException("Scenario not found"));
            String previousKey = project.selectCoverScenario(scenarioId);
            projectRepository.saveAndFlush(project);
            return previousKey;
        });
        deleteQuietly(retiredKey);
        refreshCover(projectId, scenarioId);
        return readTransactions.execute(status -> projectService.getOwnProject(ownerEmail, projectId));
    }

    // Regenerates or clears the cover when scenarioId is still the project's representative scenario.
    // Never throws to the caller: a rendering or storage failure keeps the previous valid cover intact.
    public void refreshCover(Long projectId, Long scenarioId) {
        CoverSnapshot snapshot;
        try {
            snapshot = readTransactions.execute(status -> loadCoverSnapshot(projectId, scenarioId));
        } catch (RuntimeException e) {
            log.warn("Could not read cover graph for project {}: {}", projectId, e.getMessage());
            return;
        }
        if (snapshot == null) {
            return;
        }

        String uploadedKey = null;
        try {
            if (!snapshot.graph().nodes().isEmpty()) {
                byte[] svg = renderer.render(snapshot.graph());
                String candidateKey = PREFIX + projectId + "/" + STYLE + "/" + UUID.randomUUID() + ".svg";
                storage.put(candidateKey, svg, CONTENT_TYPE);
                // Record only after put succeeds so a storage timeout does not trigger a second timeout on delete.
                uploadedKey = candidateKey;
            }
            String nextKey = uploadedKey;
            String unreferencedKey = transactions.execute(status -> swapCoverKeyIfCurrent(snapshot, nextKey));
            deleteQuietly(unreferencedKey);
        } catch (RuntimeException e) {
            deleteQuietly(uploadedKey);
            log.warn("Could not refresh automatic cover for project {}: {}", projectId, e.getMessage());
        }
    }

    public Optional<CoverImage> read(Project project) {
        String key = project.getCoverImageKey();
        if (key == null) {
            return Optional.empty();
        }
        return storage.get(key).map(image -> new CoverImage(version(key), image));
    }

    public static String version(String key) {
        return key.substring(key.lastIndexOf('/') + 1, key.lastIndexOf('.'));
    }

    // Runs before the web server accepts requests, so no cover swap can be halfway through.
    // Single-instance assumption (same as AvatarService): multi-instance setups would filter by object age.
    @Override
    public void afterSingletonsInstantiated() {
        // Without storage nothing can be drawn, and each attempt would wait for its own timeout.
        if (removeOrphans()) {
            redrawOlderCovers();
        }
    }

    private void redrawOlderCovers() {
        for (Project project : projectRepository.findAllWithCoverImageNotLike(PREFIX + "%/" + STYLE + "/%")) {
            refreshCover(project.getId(), project.getCoverScenarioId());
        }
    }

    // Returns whether the storage answered.
    boolean removeOrphans() {
        try {
            Set<String> referenced = projectRepository.findCoverImageKeys();
            for (String key : storage.keys(PREFIX)) {
                if (!referenced.contains(key)) {
                    storage.delete(key);
                    log.info("Removed unused project cover object {}", key);
                }
            }
            return true;
        } catch (StorageUnavailableException e) {
            log.warn("Unused project cover objects were not removed: {}", e.getMessage());
            return false;
        }
    }

    private void deleteQuietly(String key) {
        if (key == null) {
            return;
        }
        try {
            storage.delete(key);
        } catch (StorageUnavailableException e) {
            log.warn("Project cover object {} was not deleted; the next startup removes it", key);
        }
    }

    private CoverSnapshot loadCoverSnapshot(Long projectId, Long expectedScenarioId) {
        Project project = projectRepository.findById(projectId).orElse(null);
        if (project == null || !Objects.equals(project.getCoverScenarioId(), expectedScenarioId)) {
            return null;
        }
        Scenario scenario = scenarioRepository.findByIdAndProjectId(expectedScenarioId, projectId).orElse(null);
        if (scenario == null) {
            return null;
        }
        List<CoverNode> nodes = scenario.getComponents().stream()
                .map(component -> new CoverNode(
                        component.getKey(),
                        component.getType(),
                        component.getName(),
                        component.getPositionX(),
                        component.getPositionY()))
                .toList();
        List<CoverEdge> edges = scenario.getConnections().stream()
                .map(connection -> new CoverEdge(connection.sourceKey(), connection.port(), connection.targetKey()))
                .toList();
        CoverLoad load = scenario.getWorkload()
                .map(workload -> new CoverLoad(workload.targetKey(), workload.parameters().get("requestsPerSecond"),
                        workload.positionX(), workload.positionY()))
                .orElse(null);
        return new CoverSnapshot(projectId, scenario.getId(), scenario.getRevision(),
                new Graph(nodes, edges, load));
    }

    // Returns whichever object key is left unreferenced: the retired key if applied, or nextKey if stale.
    private String swapCoverKeyIfCurrent(CoverSnapshot snapshot, String nextKey) {
        Project project = projectRepository.findWithLockById(snapshot.projectId()).orElse(null);
        if (project == null || !Objects.equals(project.getCoverScenarioId(), snapshot.scenarioId())) {
            return nextKey;
        }
        Scenario scenario = scenarioRepository.findByIdAndProjectId(snapshot.scenarioId(), snapshot.projectId())
                .orElse(null);
        if (scenario == null || scenario.getRevision() != snapshot.revision()) {
            return nextKey;
        }
        String retiredKey = project.replaceCoverImageKey(nextKey);
        projectRepository.saveAndFlush(project);
        return retiredKey;
    }
}
