package es.codeurjc.infracture.project.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

// The load applied to the scenario (ADR 0012). It is a setting of the scenario, not a node: an empty target
// keeps the load settings until the user picks a new target. Without a position it is drawn beside its target.
@Embeddable
public record Workload(
        @Column(name = "target_key") UUID targetKey,
        String profile,
        @JdbcTypeCode(SqlTypes.JSON) @Column(nullable = false) Map<String, Integer> parameters,
        @Column(nullable = false) int seed,
        @Column(name = "position_x") Double positionX,
        @Column(name = "position_y") Double positionY) {

    public Workload {
        Objects.requireNonNull(parameters);
        if ((positionX == null) != (positionY == null)) {
            throw new IllegalArgumentException("A load position needs both coordinates");
        }
        Map<String, Integer> copy = new LinkedHashMap<>();
        parameters.forEach((key, value) -> copy.put(Objects.requireNonNull(key), Objects.requireNonNull(value)));
        parameters = Collections.unmodifiableMap(copy);
    }

    public Workload(UUID targetKey, String profile, Map<String, Integer> parameters, int seed) {
        this(targetKey, profile, parameters, seed, null, null);
    }
}
