package es.codeurjc.infracture.catalog.domain;

import java.util.List;

// consumes marks a port that takes messages out of the node it connects to, like the Worker's queue.
// forwardsCapabilities marks a port whose node also offers what all the port's targets share.
public record PortContract(
        String name,
        String label,
        List<Capability> accepts,
        int min,
        int max,
        boolean consumes,
        boolean forwardsCapabilities) {

    public PortContract(String name, String label, List<Capability> accepts, int min, int max) {
        this(name, label, accepts, min, max, false, false);
    }

    public PortContract(String name, String label, List<Capability> accepts, int min, int max, boolean consumes) {
        this(name, label, accepts, min, max, consumes, false);
    }
}
