import type { Edge } from "@xyflow/react";
import type { ComponentTypeContractDTO } from "~/features/component-catalogue/model/ComponentTypeContractDTO";
import type { ComponentNode } from "./graph-reducer";
import type { ConnectionDTO } from "./model/ConnectionDTO";

// The arrow id is the key the backend gives a connection in its issues, so both point to the same arrow.
export function connectionId({ sourceKey, port, targetKey }: ConnectionDTO) {
  return `${sourceKey}:${port}:${targetKey}`;
}

// A connection as React Flow draws it: the port is the source handle the arrow leaves from.
export function toEdge(connection: ConnectionDTO, selected = false): Edge {
  return {
    id: connectionId(connection),
    source: connection.sourceKey,
    sourceHandle: connection.port,
    target: connection.targetKey,
    selected,
  };
}

export function toConnection(edge: Edge): ConnectionDTO {
  return {
    sourceKey: edge.source,
    port: edge.sourceHandle ?? "",
    targetKey: edge.target,
  };
}

// The contract profile a node uses, if its type contract and profile are known.
export function profileOf(
  node: ComponentNode,
  contractsByType: Map<string, ComponentTypeContractDTO>,
) {
  return contractsByType
    .get(node.data.type)
    ?.profiles.find((profile) => profile.name === node.data.profile);
}

// What each node offers, mirroring ScenarioValidator.offeredCapabilities: a node with forwarding ports also
// offers what all its targets share. null means an unknown profile. visiting stops cycles.
export function offeredCapabilitiesMap(
  nodes: ComponentNode[],
  edges: Edge[],
  contractsByType: Map<string, ComponentTypeContractDTO>,
): Map<string, string[] | null> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edgesBySource = new Map<string, Edge[]>();
  for (const edge of edges) {
    const list = edgesBySource.get(edge.source) ?? [];
    list.push(edge);
    edgesBySource.set(edge.source, list);
  }
  const cache = new Map<string, string[] | null>();

  function resolve(id: string, visiting: Set<string>): string[] | null {
    if (cache.has(id)) {
      return cache.get(id) ?? null;
    }
    const node = byId.get(id);
    if (!node) return null;
    const profile = profileOf(node, contractsByType);
    if (!profile) {
      cache.set(id, null);
      return null;
    }
    const forwardingPorts = new Set(
      profile.ports
        .filter((port) => port.forwardsCapabilities)
        .map((port) => port.name),
    );
    if (forwardingPorts.size === 0) {
      cache.set(id, profile.capabilities);
      return profile.capabilities;
    }
    const targets = (edgesBySource.get(id) ?? [])
      .filter((edge) => forwardingPorts.has(edge.sourceHandle ?? ""))
      .map((edge) => edge.target);
    if (targets.length === 0) {
      cache.set(id, profile.capabilities);
      return profile.capabilities;
    }
    visiting.add(id);
    let cycleHit = false;
    let unknownTarget = false;
    let shared: Set<string> | null = null;
    for (const targetId of targets) {
      if (!byId.has(targetId)) {
        unknownTarget = true;
        break;
      }
      if (visiting.has(targetId)) {
        cycleHit = true;
        shared = new Set();
        continue;
      }
      const targetOffered = resolve(targetId, visiting);
      if (targetOffered === null) {
        unknownTarget = true;
        break;
      }
      if (!targetOffered.includes("HTTP")) {
        shared = new Set();
        continue;
      }
      if (shared === null) {
        shared = new Set(targetOffered);
      } else {
        const offeredSet = new Set(targetOffered);
        shared = new Set([...shared].filter((cap) => offeredSet.has(cap)));
      }
    }
    visiting.delete(id);
    if (unknownTarget) {
      if (!cycleHit) cache.set(id, null);
      return null;
    }
    const combined = Array.from(
      new Set([...profile.capabilities, ...(shared ?? [])]),
    );
    if (!cycleHit) cache.set(id, combined);
    return combined;
  }

  for (const node of nodes) {
    resolve(node.id, new Set());
  }
  return cache;
}

// Whether a component offers every capability the load's profile needs, such as HTTP. One whose offer is unknown
// can still be chosen, as in the backend.
export function receivesLoad(
  node: ComponentNode,
  requires: string[],
  contractsByType: Map<string, ComponentTypeContractDTO>,
  capabilitiesByNode?: Map<string, string[] | null>,
) {
  const profile = profileOf(node, contractsByType);
  const offered = capabilitiesByNode?.has(node.id)
    ? capabilitiesByNode.get(node.id)
    : (profile?.capabilities ?? []);
  if (!offered) return profile !== undefined;
  return requires.every((capability) => offered.includes(capability));
}

// Why a connection breaks the source's contract, with the backend's wording, or null when it fits.
// A node whose profile is unknown already has its own issue, so its connections are not judged.
export function connectionIssue(
  source: ComponentNode,
  port: string,
  target: ComponentNode,
  contractsByType: Map<string, ComponentTypeContractDTO>,
  capabilitiesByNode?: Map<string, string[] | null>,
): string | null {
  const sourceProfile = profileOf(source, contractsByType);
  if (!sourceProfile) return null;
  const contract = sourceProfile.ports.find(
    (candidate) => candidate.name === port,
  );
  if (!contract) {
    return `${source.data.name} has no port ${port} in profile ${sourceProfile.name}`;
  }
  const offered = capabilitiesByNode?.has(target.id)
    ? capabilitiesByNode.get(target.id)
    : profileOf(target, contractsByType)?.capabilities;
  if (!offered || contract.accepts.some((need) => offered.includes(need))) {
    return null;
  }
  return `Port ${port} of ${source.data.name} needs ${contract.accepts.join(" or ")}, which ${target.data.name} does not offer`;
}
