package es.codeurjc.infracture.examples.application;

import static org.assertj.core.api.Assertions.assertThat;

import es.codeurjc.infracture.catalog.application.ContractCatalog;
import es.codeurjc.infracture.catalog.application.ContractCatalogs;
import es.codeurjc.infracture.catalog.domain.ComponentConfiguration;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.catalog.domain.ProfileContract;
import es.codeurjc.infracture.catalog.domain.TemplateContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import es.codeurjc.infracture.examples.application.ExampleData.ExampleAccount;
import es.codeurjc.infracture.examples.application.ExampleData.ExampleProject;
import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.identity.domain.UserRole;
import es.codeurjc.infracture.project.application.ProjectDraft.ScenarioDraft;
import es.codeurjc.infracture.project.application.ScenarioValidator;
import es.codeurjc.infracture.project.domain.Component;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.Scenario;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import jakarta.validation.ValidatorFactory;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

class ExampleDataTests {

    private static final Map<String, ComponentTemplate> TEMPLATES = Stream.of(
            template("http-service", ComponentType.HTTP_SERVICE), template("worker", ComponentType.WORKER),
            template("postgresql", ComponentType.POSTGRESQL), template("redis", ComponentType.REDIS),
            template("rabbitmq", ComponentType.RABBITMQ), template("load-balancer", ComponentType.LOAD_BALANCER))
            .collect(Collectors.toMap(ComponentTemplate::getKey, template -> template));

    private final ContractCatalog contracts = ContractCatalogs.standard();
    private final ExampleData data = new ExampleData(contracts);

    @Test
    void everyExampleIsValidAndRunsWithoutWarnings() {
        ScenarioValidator scenarioValidator = new ScenarioValidator(contracts);
        try (ValidatorFactory factory = Validation.buildDefaultValidatorFactory()) {
            Validator validator = factory.getValidator();
            for (ExampleAccount account : data.accounts()) {
                User owner = new User(account.username(), null, account.email(), account.displayName(), UserRole.USER);
                assertThat(validator.validate(owner)).isEmpty();
                for (ExampleProject example : account.projects()) {
                    Project project = new Project(owner, example.draft().name(), example.draft().description());
                    assertThat(validator.validate(project)).as(example.key()).isEmpty();
                    for (ScenarioDraft draft : example.draft().scenarios()) {
                        Scenario scenario = saved(project, draft);
                        assertThat(validator.validate(scenario)).as(draft.name()).isEmpty();
                        assertThat(scenarioValidator.validate(scenario)).as(draft.name()).isEmpty();
                    }
                }
            }
        }
    }

    @Test
    void examplesCoverEveryTypeProfileAndLoadOfTheCatalogue() {
        Set<String> expected = new HashSet<>();
        for (TemplateContract contract : contracts.contracts()) {
            for (ProfileContract profile : contract.profiles()) {
                expected.add(contract.type() + "/" + profile.name());
            }
        }
        Set<String> used = new HashSet<>();
        Set<String> loads = new HashSet<>();
        for (ScenarioDraft draft : scenarios()) {
            for (Component component : saved(null, draft).getComponents()) {
                used.add(component.getType() + "/" + component.getConfiguration().profile());
            }
            loads.add(draft.workload().profile());
        }

        assertThat(used).isEqualTo(expected);
        assertThat(loads)
                .isEqualTo(contracts.workloads().stream().map(WorkloadContract::profile).collect(Collectors.toSet()));
    }

    @Test
    void oneExampleUsesTheSixComponentTypes() {
        assertThat(scenarios()).anySatisfy(draft -> assertThat(saved(null, draft).getComponents())
                .extracting(Component::getType).contains(ComponentType.values()));
    }

    @Test
    void publicProjectsOwnProjectsAndScenariosNeedASecondPage() {
        List<ExampleProject> projects = data.accounts().stream().flatMap(account -> account.projects().stream())
                .toList();

        assertThat(data.accounts()).extracting(ExampleAccount::username).containsExactly("marta", "iker");
        assertThat(projects).hasSize(16)
                .filteredOn(project -> project.draft().visibility() == ProjectVisibility.PUBLIC).hasSize(12);
        assertThat(data.accounts().getFirst().projects()).hasSize(11);
        assertThat(projects).anySatisfy(project -> assertThat(project.draft().scenarios()).hasSize(11));
        assertThat(data.accounts()).allSatisfy(account -> assertThat(account.projects())
                .extracting(ExampleProject::key).doesNotHaveDuplicates());
    }

    private List<ScenarioDraft> scenarios() {
        List<ScenarioDraft> scenarios = new ArrayList<>();
        data.accounts().forEach(account -> account.projects()
                .forEach(project -> scenarios.addAll(project.draft().scenarios())));
        return scenarios;
    }

    private static Scenario saved(Project project, ScenarioDraft draft) {
        Scenario scenario = new Scenario(project, draft.name(), draft.description());
        scenario.replaceGraph(1, draft.components(), draft.connections(), draft.workload(), TEMPLATES);
        return scenario;
    }

    private static ComponentTemplate template(String key, ComponentType type) {
        return new ComponentTemplate(key, key, type, true, new ComponentConfiguration(null, Map.of()));
    }
}
