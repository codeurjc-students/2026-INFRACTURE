package es.codeurjc.infracture.execution.application;

import java.util.Map;
import java.util.UUID;

// What Docker says about a plan: each node by key, the load, and the connection proxy when present. A node
// whose container no longer exists is missing; load or proxy is null when its container does not exist.
public record RuntimeStatus(Map<UUID, ComponentStatus> nodes, ComponentStatus load, ComponentStatus proxy) {

    public RuntimeStatus(Map<UUID, ComponentStatus> nodes, ComponentStatus load) {
        this(nodes, load, null);
    }

    public RuntimeStatus {
        nodes = Map.copyOf(nodes);
    }
}
