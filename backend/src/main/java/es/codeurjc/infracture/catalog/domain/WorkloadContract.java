package es.codeurjc.infracture.catalog.domain;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

// A load profile and the capabilities its target must offer.
public record WorkloadContract(String profile, int version, List<ParameterContract> parameters,
        List<Capability> requires, List<ParameterSumContract> parameterSums) {

    public static final ParameterContract SEED = new ParameterContract("seed", "Random seed", null,
            "Fixed number that reproduces the same request sequence.", 0, Integer.MAX_VALUE, 0);

    public record ParameterSumContract(List<String> fields, int target, String code) {
    }

    public Map<String, Integer> initialParameters() {
        Map<String, Integer> defaults = new LinkedHashMap<>();
        for (ParameterContract parameter : parameters) {
            defaults.put(parameter.name(), parameter.defaultValue());
        }
        return Collections.unmodifiableMap(defaults);
    }

    public List<ContractViolation> check(Map<String, Integer> values) {
        List<ContractViolation> violations = new ArrayList<>(ParameterContract.check(parameters, values, profile));
        Set<String> invalidFields = violations.stream()
                .map(ContractViolation::field)
                .collect(Collectors.toSet());
        for (ParameterSumContract rule : parameterSums) {
            boolean allValid = rule.fields().stream()
                    .allMatch(field -> values.containsKey(field) && !invalidFields.contains(field));
            if (!allValid) {
                continue;
            }
            int sum = rule.fields().stream().mapToInt(values::get).sum();
            if (sum != rule.target()) {
                violations.add(new ContractViolation(rule.code(), null,
                        "%s must sum to %d (got %d)".formatted(joinFields(rule.fields()), rule.target(), sum)));
            }
        }
        return violations;
    }

    private static String joinFields(List<String> fields) {
        if (fields.size() <= 1) {
            return String.join("", fields);
        }
        return String.join(", ", fields.subList(0, fields.size() - 1)) + " and " + fields.getLast();
    }
}
