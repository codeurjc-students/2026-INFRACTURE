package es.codeurjc.infracture.project.persistence;

import es.codeurjc.infracture.catalog.domain.ComponentType;
import es.codeurjc.infracture.project.domain.Component;
import es.codeurjc.infracture.project.domain.Project;
import es.codeurjc.infracture.project.domain.ProjectVisibility;
import es.codeurjc.infracture.project.domain.Scenario;
import jakarta.persistence.criteria.CriteriaBuilder;
import jakarta.persistence.criteria.CriteriaQuery;
import jakarta.persistence.criteria.Expression;
import jakarta.persistence.criteria.Nulls;
import jakarta.persistence.criteria.Path;
import jakarta.persistence.criteria.Predicate;
import jakarta.persistence.criteria.Root;
import jakarta.persistence.criteria.Subquery;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.data.jpa.domain.Specification;

// The published projects anyone can list. Blocks and load are those of the cover scenario, the one Discover draws.
public final class PublicProjectSpecification {

    private PublicProjectSpecification() {
    }

    // Repeating a block asks for that many of them. Blank author and pattern mean no filter.
    public static Specification<Project> matching(String author, String pattern, List<ComponentType> blocks) {
        Map<ComponentType, Long> needed = blocks.stream()
                .collect(Collectors.groupingBy(Function.identity(), Collectors.counting()));
        return (project, query, cb) -> {
            Path<Object> owner = project.get("owner");
            List<Predicate> conditions = new ArrayList<>(List.of(
                    cb.equal(project.get("visibility"), ProjectVisibility.PUBLIC),
                    cb.isTrue(owner.get("active")),
                    cb.isNull(project.get("deletionRequestedAt"))));
            if (!author.isEmpty()) {
                conditions.add(cb.equal(cb.lower(owner.get("username")), author));
            }
            if (!pattern.isEmpty()) {
                conditions.add(cb.or(
                        cb.like(cb.lower(project.get("name")), pattern, '\\'),
                        cb.like(cb.lower(project.get("description")), pattern, '\\')));
            }
            // An empty project has nothing to discover, so it only shows to whoever looks for it.
            if (author.isEmpty() && pattern.isEmpty()) {
                conditions.add(cb.gt(countComponents(project, query, cb, null), 0L));
            }
            needed.forEach((type, count) -> conditions.add(
                    cb.ge(countComponents(project, query, cb, type), count)));
            return cb.and(conditions);
        };
    }

    // Needs an unsorted Pageable: a sorted one replaces this order.
    public static Specification<Project> byHighestLoad() {
        return (project, query, cb) -> {
            Subquery<Integer> load = query.subquery(Integer.class);
            Root<Scenario> scenario = load.from(Scenario.class);
            Expression<String> requestsPerSecond = cb.function("jsonb_extract_path_text", String.class,
                    scenario.join("workload").get("parameters"), cb.literal("requestsPerSecond"));
            load.select(requestsPerSecond.cast(Integer.class))
                    .where(cb.equal(scenario.get("id"), project.get("coverScenarioId")));
            query.orderBy(cb.desc(load, Nulls.LAST), cb.desc(project.get("id")));
            return null;
        };
    }

    private static Subquery<Long> countComponents(Root<Project> project, CriteriaQuery<?> query, CriteriaBuilder cb,
            ComponentType type) {
        Subquery<Long> count = query.subquery(Long.class);
        Root<Component> component = count.from(Component.class);
        Predicate inCover = cb.equal(component.get("scenario").get("id"), project.get("coverScenarioId"));
        return count.select(cb.count(component))
                .where(type == null ? inCover : cb.and(inCover, cb.equal(component.get("type"), type)));
    }
}
