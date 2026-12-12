package es.codeurjc.infracture.project.application;

import es.codeurjc.infracture.catalog.application.ComponentTemplateService;
import es.codeurjc.infracture.catalog.application.ContractCatalog;
import es.codeurjc.infracture.catalog.domain.Capability;
import es.codeurjc.infracture.catalog.domain.ComponentTemplate;
import es.codeurjc.infracture.catalog.domain.ContractViolation;
import es.codeurjc.infracture.catalog.domain.ParameterContract;
import es.codeurjc.infracture.catalog.domain.PortContract;
import es.codeurjc.infracture.catalog.domain.ProfileContract;
import es.codeurjc.infracture.catalog.domain.TemplateContract;
import es.codeurjc.infracture.catalog.domain.WorkloadContract;
import es.codeurjc.infracture.project.domain.Component;
import es.codeurjc.infracture.project.domain.Connection;
import es.codeurjc.infracture.project.domain.Scenario;
import es.codeurjc.infracture.project.domain.ValidationIssue;
import es.codeurjc.infracture.project.domain.ValidationIssue.Kind;
import es.codeurjc.infracture.project.domain.ValidationIssue.Severity;
import es.codeurjc.infracture.project.domain.ValidationIssue.Target;
import es.codeurjc.infracture.project.domain.Workload;
import java.util.ArrayList;
import java.util.Collection;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

// Only reports issues. It never blocks saving, so drafts are kept.
@Service
public class ScenarioValidator {

    public static final int DEFAULT_MAX_COMPONENTS = 12;
    private static final Target WORKLOAD = new Target(Kind.WORKLOAD, null);
    private static final Target SCENARIO = new Target(Kind.SCENARIO, null);

    private final ContractCatalog contracts;
    private final Function<Collection<String>, Map<String, ComponentTemplate>> templatesByKey;
    private final int maxComponents;

    @Autowired
    public ScenarioValidator(ContractCatalog contracts, ComponentTemplateService templateService,
            @Value("${infracture.execution.max-components:" + DEFAULT_MAX_COMPONENTS + "}") int maxComponents) {
        this(contracts, templateService::getTemplatesByKey, maxComponents);
    }

    public ScenarioValidator(ContractCatalog contracts) {
        this(contracts, keys -> Map.of(), DEFAULT_MAX_COMPONENTS);
    }

    ScenarioValidator(ContractCatalog contracts,
            Function<Collection<String>, Map<String, ComponentTemplate>> templatesByKey) {
        this(contracts, templatesByKey, DEFAULT_MAX_COMPONENTS);
    }

    ScenarioValidator(ContractCatalog contracts,
            Function<Collection<String>, Map<String, ComponentTemplate>> templatesByKey, int maxComponents) {
        if (maxComponents < 1) {
            throw new IllegalArgumentException("infracture.execution.max-components must be at least 1");
        }
        this.contracts = contracts;
        this.templatesByKey = templatesByKey;
        this.maxComponents = maxComponents;
    }

    public List<ValidationIssue> validate(Scenario scenario) {
        List<ValidationIssue> issues = new ArrayList<>();
        // Connections only hold node keys, so nodes are looked up by key.
        Map<UUID, Component> nodes = new HashMap<>();
        Set<String> templateKeys = new HashSet<>();
        for (Component component : scenario.getComponents()) {
            nodes.put(component.getKey(), component);
            templateKeys.add(component.getTemplateKey());
        }
        Map<String, ComponentTemplate> templates = templateKeys.isEmpty()
                ? Map.of()
                : templatesByKey.apply(templateKeys);
        for (Component component : scenario.getComponents()) {
            checkAvailability(component, templates, issues);
            checkConfiguration(component, issues);
            checkCardinalities(component, scenario, issues);
        }
        Map<UUID, List<Capability>> capabilitiesCache = new HashMap<>();
        for (Connection connection : scenario.getConnections()) {
            checkConnection(connection, nodes.get(connection.sourceKey()), nodes.get(connection.targetKey()), scenario,
                    nodes, capabilitiesCache, issues);
        }
        findCycles(scenario, nodes, issues);
        findUnconsumedBrokers(scenario, nodes, capabilitiesCache, issues);
        if (nodes.isEmpty()) {
            issues.add(new ValidationIssue(Severity.ERROR, "EMPTY_SCENARIO",
                    "Add at least one component to run the scenario", SCENARIO, null));
        } else if (nodes.size() > maxComponents) {
            issues.add(new ValidationIssue(Severity.ERROR, "SCENARIO_COMPONENT_LIMIT_EXCEEDED",
                    "A runnable scenario can have at most %d components (this scenario has %d)"
                            .formatted(maxComponents, nodes.size()),
                    SCENARIO, null));
        }
        checkWorkload(scenario, nodes, capabilitiesCache, issues);
        return issues;
    }

    private void checkAvailability(Component component, Map<String, ComponentTemplate> templates,
            List<ValidationIssue> issues) {
        ComponentTemplate template = templates.get(component.getTemplateKey());
        if (template != null && !template.isEnabled()) {
            issues.add(new ValidationIssue(Severity.ERROR, "TEMPLATE_DISABLED",
                    "%s uses disabled template %s and cannot run until it is re-enabled"
                            .formatted(component.getName(), template.getName()),
                    componentTarget(component), null));
        }
    }

    private void checkConfiguration(Component component, List<ValidationIssue> issues) {
        Target target = componentTarget(component);
        TemplateContract contract = contracts.find(component.getType()).orElse(null);
        if (contract == null) {
            issues.add(new ValidationIssue(Severity.ERROR, "UNKNOWN_TYPE", component.getType() + " has no contract",
                    target, null));
            return;
        }
        for (ContractViolation violation : contract.check(component.getConfiguration())) {
            issues.add(new ValidationIssue(Severity.ERROR, violation.code(), violation.message(), target,
                    violation.field()));
        }
    }

    // Each port of the profile needs between its minimum and maximum outgoing
    // connections.
    private void checkCardinalities(Component component, Scenario scenario, List<ValidationIssue> issues) {
        ProfileContract profile = profile(component);
        if (profile == null) {
            return;
        }
        for (PortContract port : profile.ports()) {
            int count = 0;
            for (Connection connection : scenario.connectionsFrom(component.getKey())) {
                if (connection.port().equals(port.name())) {
                    count++;
                }
            }
            if (count < port.min()) {
                issues.add(new ValidationIssue(Severity.ERROR, "MISSING_CONNECTION",
                        "%s needs at least %d connection on port %s".formatted(component.getName(), port.min(),
                                port.name()),
                        componentTarget(component), port.name()));
            } else if (count > port.max()) {
                issues.add(new ValidationIssue(Severity.ERROR, "TOO_MANY_CONNECTIONS",
                        "%s accepts at most %d connection on port %s".formatted(component.getName(), port.max(),
                                port.name()),
                        componentTarget(component), port.name()));
            } else if (port.forwardsCapabilities() && port.max() > 1 && count == 1) {
                issues.add(new ValidationIssue(Severity.WARNING, "SINGLE_BACKEND",
                        "%s has only one backend on port %s, so traffic is not distributed and there is no failover"
                                .formatted(component.getName(), port.name()),
                        componentTarget(component), port.name()));
            }
        }
    }

    // A node without a known profile already has its own issue, so its connections
    // are not judged.
    private void checkConnection(Connection connection, Component source, Component target, Scenario scenario,
            Map<UUID, Component> nodes, Map<UUID, List<Capability>> capabilitiesCache,
            List<ValidationIssue> issues) {
        ProfileContract sourceProfile = profile(source);
        if (sourceProfile == null) {
            return;
        }
        String port = connection.port();
        PortContract portContract = port(sourceProfile, port);
        if (portContract == null) {
            issues.add(new ValidationIssue(Severity.ERROR, "UNKNOWN_PORT", "%s has no port %s in profile %s"
                    .formatted(source.getName(), port, sourceProfile.name()), connectionTarget(connection), port));
            return;
        }
        List<Capability> offered = offeredCapabilities(target, scenario, nodes, capabilitiesCache, new HashSet<>());
        if (offered == null) {
            return;
        }
        for (Capability capability : portContract.accepts()) {
            if (offered.contains(capability)) {
                return;
            }
        }
        String needs = String.join(" or ", portContract.accepts().stream().map(Capability::name).toList());
        issues.add(new ValidationIssue(Severity.ERROR, "CAPABILITY_MISMATCH",
                "Port %s of %s needs %s, which %s does not offer".formatted(port, source.getName(), needs,
                        target.getName()),
                connectionTarget(connection), port));
    }

    // Depth-first search from every node: a connection that reaches a node on the
    // current path closes a cycle.
    private static void findCycles(Scenario scenario, Map<UUID, Component> nodes, List<ValidationIssue> issues) {
        Set<UUID> visited = new HashSet<>();
        Set<UUID> onPath = new HashSet<>();
        for (Component component : scenario.getComponents()) {
            visit(component.getKey(), scenario, nodes, visited, onPath, issues);
        }
    }

    private static void visit(UUID key, Scenario scenario, Map<UUID, Component> nodes, Set<UUID> visited,
            Set<UUID> onPath, List<ValidationIssue> issues) {

        if (visited.contains(key)) {
            return;
        }
        visited.add(key);
        onPath.add(key);
        for (Connection connection : scenario.connectionsFrom(key)) {
            if (onPath.contains(connection.targetKey())) {
                issues.add(new ValidationIssue(Severity.ERROR, "DEPENDENCY_CYCLE", "%s → %s closes a dependency cycle"
                        .formatted(nodes.get(key).getName(), nodes.get(connection.targetKey()).getName()),
                        connectionTarget(connection), connection.port()));
            } else {
                visit(connection.targetKey(), scenario, nodes, visited, onPath, issues);
            }
        }
        onPath.remove(key);
    }

    // A broker that receives tasks but that no consuming port reads from accumulates them. Whether a
    // connection consumes is a property of the source port, not of the source type.
    private void findUnconsumedBrokers(Scenario scenario, Map<UUID, Component> nodes,
            Map<UUID, List<Capability>> capabilitiesCache, List<ValidationIssue> issues) {
        for (Component broker : scenario.getComponents()) {
            List<Capability> offered = offeredCapabilities(broker, scenario, nodes, capabilitiesCache, new HashSet<>());
            if (offered == null || !offered.contains(Capability.MESSAGE_BROKER)) {
                continue;
            }
            boolean published = false;
            boolean consumed = false;
            for (Connection connection : scenario.getConnections()) {
                if (!connection.targetKey().equals(broker.getKey())) {
                    continue;
                }
                ProfileContract sourceProfile = profile(nodes.get(connection.sourceKey()));
                PortContract port = sourceProfile == null ? null : port(sourceProfile, connection.port());
                // An unknown source or port already has its own issue.
                if (port == null) {
                    continue;
                }
                if (port.consumes()) {
                    consumed = true;
                } else {
                    published = true;
                }
            }
            if (published && !consumed) {
                issues.add(new ValidationIssue(Severity.WARNING, "NO_CONSUMER",
                        "Tasks published to %s accumulate because no Worker consumes them".formatted(broker.getName()),
                        componentTarget(broker), null));
            }
        }
    }

    // The load is optional: without one the scenario runs with no traffic. An empty scenario already
    // has its own error, so it gets no warning about the load.
    private void checkWorkload(Scenario scenario, Map<UUID, Component> nodes,
            Map<UUID, List<Capability>> capabilitiesCache, List<ValidationIssue> issues) {
        Optional<Workload> found = scenario.getWorkload();
        if (found.isEmpty()) {
            if (nodes.isEmpty()) {
                return;
            }
            issues.add(new ValidationIssue(Severity.WARNING, "NO_WORKLOAD",
                    "The scenario has no load, so the experiment receives no traffic", WORKLOAD, null));
            return;
        }
        Workload workload = found.get();
        WorkloadContract contract = null;
        if (workload.profile() == null) {
            issues.add(new ValidationIssue(Severity.ERROR, "MISSING_PROFILE", "The load needs a profile", WORKLOAD,
                    "profile"));
        } else {
            contract = contracts.workload(workload.profile()).orElse(null);
            if (contract == null) {
                issues.add(new ValidationIssue(Severity.ERROR, "UNKNOWN_PROFILE",
                        "There is no load profile " + workload.profile(), WORKLOAD, "profile"));
            } else {
                for (ContractViolation violation : contract.check(workload.parameters())) {
                    issues.add(new ValidationIssue(Severity.ERROR, violation.code(), violation.message(), WORKLOAD,
                            violation.field()));
                }
            }
        }
        for (ContractViolation violation : ParameterContract.check(List.of(WorkloadContract.SEED),
                Map.of(WorkloadContract.SEED.name(), workload.seed()), workload.profile())) {
            issues.add(new ValidationIssue(Severity.ERROR, violation.code(), violation.message(), WORKLOAD,
                    violation.field()));
        }
        if (workload.targetKey() == null) {
            issues.add(new ValidationIssue(Severity.ERROR, "WORKLOAD_WITHOUT_TARGET",
                    "Choose the node that receives the load", WORKLOAD, "targetKey"));
            return;
        }
        Component target = nodes.get(workload.targetKey());
        List<Capability> offered = offeredCapabilities(target, scenario, nodes, capabilitiesCache, new HashSet<>());
        // A target without a known profile already has its own issue.
        if (contract != null && offered != null && !offered.containsAll(contract.requires())) {
            String needs = String.join(" and ", contract.requires().stream().map(Capability::name).toList());
            issues.add(new ValidationIssue(Severity.ERROR, "CAPABILITY_MISMATCH",
                    "The load %s needs %s, which %s does not offer".formatted(contract.profile(), needs,
                            target.getName()),
                    WORKLOAD, "targetKey"));
        }
    }

    // What a node offers, or null when its profile or a forwarded target's is unknown. A node with forwarding ports
    // also offers what all its targets share. visiting stops cycles.
    private List<Capability> offeredCapabilities(Component component, Scenario scenario, Map<UUID, Component> nodes,
            Map<UUID, List<Capability>> cache, Set<UUID> visiting) {
        if (cache.containsKey(component.getKey())) {
            return cache.get(component.getKey());
        }
        ProfileContract profile = profile(component);
        if (profile == null) {
            cache.put(component.getKey(), null);
            return null;
        }
        Set<String> forwardingPorts = new HashSet<>();
        for (PortContract port : profile.ports()) {
            if (port.forwardsCapabilities()) {
                forwardingPorts.add(port.name());
            }
        }
        if (forwardingPorts.isEmpty()) {
            cache.put(component.getKey(), profile.capabilities());
            return profile.capabilities();
        }
        List<Connection> forwarded = scenario.connectionsFrom(component.getKey()).stream()
                .filter(connection -> forwardingPorts.contains(connection.port()))
                .toList();
        if (forwarded.isEmpty()) {
            cache.put(component.getKey(), profile.capabilities());
            return profile.capabilities();
        }
        visiting.add(component.getKey());
        boolean cycleHit = false;
        boolean unknownTarget = false;
        EnumSet<Capability> shared = null;
        for (Connection connection : forwarded) {
            Component target = nodes.get(connection.targetKey());
            if (target == null) {
                unknownTarget = true;
                break;
            }
            if (visiting.contains(target.getKey())) {
                cycleHit = true;
                shared = EnumSet.noneOf(Capability.class);
                continue;
            }
            List<Capability> targetOffered = offeredCapabilities(target, scenario, nodes, cache, visiting);
            if (targetOffered == null) {
                unknownTarget = true;
                break;
            }
            if (!targetOffered.contains(Capability.HTTP)) {
                shared = EnumSet.noneOf(Capability.class);
                continue;
            }
            EnumSet<Capability> offered = EnumSet.copyOf(targetOffered);
            if (shared == null) {
                shared = offered;
            } else {
                shared.retainAll(offered);
            }
        }
        visiting.remove(component.getKey());
        if (unknownTarget) {
            if (!cycleHit) {
                cache.put(component.getKey(), null);
            }
            return null;
        }
        EnumSet<Capability> result = EnumSet.copyOf(profile.capabilities());
        if (shared != null) {
            result.addAll(shared);
        }
        List<Capability> list = List.copyOf(result);
        // Partial result, so it is not cached. findCycles already reports the cycle.
        if (!cycleHit) {
            cache.put(component.getKey(), list);
        }
        return list;
    }

    private static PortContract port(ProfileContract profile, String name) {
        for (PortContract candidate : profile.ports()) {
            if (candidate.name().equals(name)) {
                return candidate;
            }
        }
        return null;
    }

    // The profile the node uses, or null when its type or profile is unknown.
    private ProfileContract profile(Component component) {
        TemplateContract contract = contracts.find(component.getType()).orElse(null);
        return contract == null ? null : contract.profile(component.getConfiguration().profile()).orElse(null);
    }

    private static Target componentTarget(Component component) {
        return new Target(Kind.COMPONENT, component.getKey().toString());
    }

    private static Target connectionTarget(Connection connection) {
        return new Target(Kind.CONNECTION,
                connection.sourceKey() + ":" + connection.port() + ":" + connection.targetKey());
    }
}
