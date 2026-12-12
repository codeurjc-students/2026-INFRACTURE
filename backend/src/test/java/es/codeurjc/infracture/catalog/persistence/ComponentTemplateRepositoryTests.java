package es.codeurjc.infracture.catalog.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import es.codeurjc.infracture.catalog.application.ComponentTemplateService;
import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.identity.persistence.UserRepository;
import es.codeurjc.infracture.project.domain.ComponentDraft;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.persistence.ProjectRepository;
import es.codeurjc.infracture.project.persistence.ScenarioRepository;
import jakarta.persistence.EntityManager;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.annotation.Transactional;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest
@TestPropertySource("classpath:admin-test.properties")
@Testcontainers
@Transactional
class ComponentTemplateRepositoryTests {

    @Container
    @ServiceConnection
    static final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.7-alpine");

    private final ComponentTemplateRepository repository;
    private final ComponentTemplateService service;
    private final UserRepository userRepository;
    private final ProjectRepository projectRepository;
    private final ScenarioRepository scenarioRepository;
    private final EntityManager entityManager;

    @Autowired
    ComponentTemplateRepositoryTests(
            ComponentTemplateRepository repository,
            ComponentTemplateService service,
            UserRepository userRepository,
            ProjectRepository projectRepository,
            ScenarioRepository scenarioRepository,
            EntityManager entityManager) {
        this.repository = repository;
        this.service = service;
        this.userRepository = userRepository;
        this.projectRepository = projectRepository;
        this.scenarioRepository = scenarioRepository;
        this.entityManager = entityManager;
    }

    @Test
    void readsTheInitialConfigurationThatEachTemplateGivesToNewNodes() {
        Map<String, ComponentConfiguration> initial = new java.util.HashMap<>();
        repository.findAllByKeyIn(List.of("http-service", "worker", "postgresql", "redis", "load-generator"))
                .forEach(template -> initial.put(template.getKey(), template.getInitialConfiguration()));

        assertThat(initial.get("http-service"))
                .isEqualTo(new ComponentConfiguration("STATELESS", Map.of(
                        "responseDelayMs", 0,
                        "responseJitterMs", 0,
                        "maxConcurrentRequests", 20,
                        "errorRatePercent", 0)));
        assertThat(initial.get("worker")).isEqualTo(new ComponentConfiguration("CONSUMER",
                Map.of("processingMs", 100, "concurrency", 1, "failurePercent", 0, "maxAttempts", 3)));
        assertThat(initial.get("postgresql"))
                .isEqualTo(new ComponentConfiguration("DEFAULT", Map.of("queryDelayMs", 0)));
        assertThat(initial.get("redis")).isEqualTo(new ComponentConfiguration("DEFAULT", Map.of()));
        assertThat(initial).doesNotContainKey("load-generator");
    }

    @Test
    void returnsOnlyEnabledTemplatesOrderedByName() {
        repository.deleteAllInBatch();
        repository.saveAllAndFlush(List.of(
                new ComponentTemplate(
                        "a-rabbitmq",
                        "Enabled RabbitMQ",
                        ComponentType.RABBITMQ,
                        true, new ComponentConfiguration("DEFAULT", Map.of())),
                new ComponentTemplate(
                        "z-http-service",
                        "Enabled HTTP Service",
                        ComponentType.HTTP_SERVICE,
                        true, new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                new ComponentTemplate(
                        "m-redis",
                        "Enabled Redis",
                        ComponentType.REDIS,
                        true, new ComponentConfiguration("DEFAULT", Map.of())),
                new ComponentTemplate(
                        "disabled-worker",
                        "Disabled Worker",
                        ComponentType.WORKER,
                        false, new ComponentConfiguration("CONSUMER",
                                Map.of("processingMs", 100, "failurePercent", 0, "maxAttempts", 3)))));

        Page<ComponentTemplate> enabledTemplates = service.getEnabledTemplates(PageRequest.of(0, 10), "", null);

        assertThat(enabledTemplates.getContent())
                .extracting(ComponentTemplate::getKey, ComponentTemplate::getType)
                .containsExactly(
                        tuple("z-http-service", ComponentType.HTTP_SERVICE),
                        tuple("a-rabbitmq", ComponentType.RABBITMQ),
                        tuple("m-redis", ComponentType.REDIS));
    }

    @Test
    void filtersBeforePaginatingVariantsWithEqualNamesByKey() {
        repository.deleteAllInBatch();
        repository.saveAllAndFlush(List.of(
                new ComponentTemplate("http-b", "HTTP Service", ComponentType.HTTP_SERVICE, true,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                new ComponentTemplate("http-a", "HTTP Service", ComponentType.HTTP_SERVICE, true,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                new ComponentTemplate("worker", "HTTP Service", ComponentType.WORKER, true,
                        new ComponentConfiguration("CONSUMER",
                                Map.of("processingMs", 100, "failurePercent", 0, "maxAttempts", 3))),
                new ComponentTemplate("other-http", "Other Service", ComponentType.HTTP_SERVICE, true,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0))),
                new ComponentTemplate("http-disabled", "HTTP Service", ComponentType.HTTP_SERVICE, false,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 0)))));

        Page<ComponentTemplate> firstPage = service.getEnabledTemplates(
                PageRequest.of(0, 1), "  hTtP  ", ComponentType.HTTP_SERVICE);
        Page<ComponentTemplate> secondPage = service.getEnabledTemplates(
                PageRequest.of(1, 1), "  hTtP  ", ComponentType.HTTP_SERVICE);

        assertThat(firstPage.getContent()).extracting(ComponentTemplate::getKey).containsExactly("http-a");
        assertThat(firstPage.getTotalElements()).isEqualTo(2);
        assertThat(firstPage.getTotalPages()).isEqualTo(2);
        assertThat(firstPage.hasNext()).isTrue();
        assertThat(secondPage.getContent()).extracting(ComponentTemplate::getKey).containsExactly("http-b");
        assertThat(secondPage.hasNext()).isFalse();

        Page<ComponentTemplate> withoutType = service.getEnabledTemplates(
                PageRequest.of(0, 10), "  hTtP  ", null);
        assertThat(withoutType.getContent()).extracting(ComponentTemplate::getKey)
                .containsExactly("http-a", "http-b", "worker");
        assertThat(withoutType.getTotalElements()).isEqualTo(3);
    }

    @Test
    void listsSystemTemplatesInStableOrderAndKeepsSavedNodesUntouchedWhenRenamedOrDisabled() {
        ComponentTemplate http = repository.findByKey("http-service").orElseThrow();
        User owner = userRepository.saveAndFlush(new User("catalog_owner", "hash", "catalog@example.test",
                "Catalog Owner", UserRole.USER));
        Project project = projectRepository.saveAndFlush(new Project(owner, "Catalog Lab", null));
        Scenario scenario = scenarioRepository.saveAndFlush(new Scenario(project, "Availability Check", null));
        UUID nodeKey = UUID.randomUUID();
        scenario.replaceGraph(1,
                List.of(new ComponentDraft(nodeKey, http.getKey(), "API", 10, 20,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 50)))),
                List.of(), null, Map.of(http.getKey(), http));
        scenarioRepository.saveAndFlush(scenario);

        service.updateTemplate("http-service", "Edge API", false);
        entityManager.flush();
        entityManager.clear();

        assertThat(service.getAllTemplates())
                .extracting(ComponentTemplate::getKey, ComponentTemplate::isEnabled)
                .containsExactly(
                        tuple("http-service", false),
                        tuple("load-balancer", true),
                        tuple("postgresql", true),
                        tuple("rabbitmq", true),
                        tuple("redis", true),
                        tuple("worker", true));

        assertThat(service.getEnabledTemplates(PageRequest.of(0, 10), "", null).getContent())
                .extracting(ComponentTemplate::getKey)
                .doesNotContain("http-service");

        Scenario reloadedScenario = scenarioRepository.findById(scenario.getId()).orElseThrow();
        assertThat(reloadedScenario.getComponents()).hasSize(1);
        assertThat(reloadedScenario.getComponents().getFirst().getConfiguration())
                .isEqualTo(new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 50)));

        service.updateTemplate("http-service", "HTTP Service", true);
        entityManager.flush();
        entityManager.clear();

        assertThat(service.getEnabledTemplates(PageRequest.of(0, 10), "", null).getContent())
                .extracting(ComponentTemplate::getKey)
                .contains("http-service");
    }

    @Test
    void preservesOutOfRangeParameterValuesOnSavedComponentsForVisibleValidation() {
        ComponentTemplate http = repository.findByKey("http-service").orElseThrow();
        User owner = userRepository.saveAndFlush(new User("range_owner", "hash", "range@example.test",
                "Range Owner", UserRole.USER));
        Project project = projectRepository.saveAndFlush(new Project(owner, "Range Lab", null));
        Scenario scenario = scenarioRepository.saveAndFlush(new Scenario(project, "Out Of Range", null));
        UUID nodeKey = UUID.randomUUID();
        scenario.replaceGraph(1,
                List.of(new ComponentDraft(nodeKey, http.getKey(), "Slow API", 10, 20,
                        new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 9999)))),
                List.of(), null, Map.of(http.getKey(), http));
        scenarioRepository.saveAndFlush(scenario);

        entityManager.flush();
        entityManager.clear();

        Scenario reloaded = scenarioRepository.findById(scenario.getId()).orElseThrow();
        assertThat(reloaded.getComponents().getFirst().getConfiguration())
                .isEqualTo(new ComponentConfiguration("STATELESS", Map.of("responseDelayMs", 9999)));
    }
}
