package es.codeurjc.infracture.execution.domain;

import java.util.List;

public enum FaultStatus {
    PENDING,
    ACTIVE,
    REVERTING,
    ENDED,
    FAILED;

    public static final List<FaultStatus> OPEN = List.of(PENDING, ACTIVE, REVERTING);
    public static final List<FaultStatus> APPLIED = List.of(ACTIVE, REVERTING);
    public static final List<FaultStatus> WORK = List.of(PENDING, REVERTING);

    public boolean isOpen() {
        return this == PENDING || this == ACTIVE || this == REVERTING;
    }
}
