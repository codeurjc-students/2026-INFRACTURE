package es.codeurjc.infracture.catalog.domain;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

// A load profile: its contract version, integer parameters, cross-field sum rules, the capabilities its
// target must offer, and the values a new load starts with in the editor.
public record WorkloadContract(String profile, int version, List<ParameterContract> parameters,
        List<Capability> requires, Map<String, Integer> initialParameters,
        List<ParameterSumContract> parameterSums) {

    public static final ParameterContract SEED = new ParameterContract("seed", 0, Integer.MAX_VALUE);

    public record ParameterSumContract(List<String> fields, int target, String code) {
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
