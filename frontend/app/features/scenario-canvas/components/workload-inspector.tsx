import { DicesIcon, GaugeIcon, Trash2Icon, XIcon } from "lucide-react";
import { useId, useState, type Dispatch } from "react";
import { Button } from "~/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { cn } from "cn";
import type { ComponentTypeContractDTO } from "~/features/component-catalogue/model/ComponentTypeContractDTO";
import type { WorkloadProfileDTO } from "~/features/component-catalogue/model/WorkloadProfileDTO";
import { receivesLoad } from "../connections";
import type { CanvasAction, ComponentNode } from "../graph-reducer";
import type { ValidationIssueDTO } from "../model/ValidationIssueDTO";
import type { WorkloadDTO } from "../model/WorkloadDTO";
import IssueNote from "./issue-note";
import ParameterField from "./parameter-field";

// A random seed in the range every load profile accepts.
export function randomSeed(max: number) {
  const [value] = crypto.getRandomValues(new Uint32Array(1));
  return value % (max + 1);
}

// The scenario load in the side panel (ADR 0012): the component that receives the traffic, the
// profile and its numbers. It is a setting of the scenario, not a component, so it has its own panel.
export default function WorkloadInspector({
  workload,
  profiles,
  nodes,
  contractsByType,
  capabilitiesByNode,
  issues,
  readOnly,
  dispatch,
  onAdd,
  onClose,
}: Readonly<{
  workload: WorkloadDTO | null;
  profiles: WorkloadProfileDTO[];
  nodes: ComponentNode[];
  contractsByType: Map<string, ComponentTypeContractDTO>;
  capabilitiesByNode?: Map<string, string[] | null>;
  // The issues on the load from the last save.
  issues: ValidationIssueDTO[];
  // An experiment holds the scenario: the form shows the values but changes nothing.
  readOnly: boolean;
  dispatch: Dispatch<CanvasAction>;
  onAdd: () => void;
  onClose: () => void;
}>) {
  const targetId = useId();
  const profileId = useId();
  // A new seed replaces the seed field, which otherwise keeps what the user typed.
  const [seedVersion, setSeedVersion] = useState(0);
  const profile = profiles.find(
    (candidate) => candidate.name === workload?.profile,
  );
  const fieldIssue = (field: string) =>
    issues.find((issue) => issue.field === field);
  const shownFields = new Set([
    "targetKey",
    "profile",
    "seed",
    ...(profile?.parameters.map((parameter) => parameter.name) ?? []),
  ]);
  const otherIssues = issues.filter(
    (issue) => !issue.field || !shownFields.has(issue.field),
  );
  // A target must offer every capability the profile needs, such as HTTP (and for a Load Balancer,
  // the capabilities shared by all its connected backends; a balancer whose backend profile is unknown
  // stays selectable, matching ScenarioValidator's null-skip rule).
  const accepts = (node: ComponentNode) =>
    receivesLoad(
      node,
      profile?.requires ?? [],
      contractsByType,
      capabilitiesByNode,
    );
  // Only the components that can receive the load. A saved target that no longer fits (its profile
  // changed) stays listed so the field still names it, next to its error.
  const targets = nodes.filter(
    (node) => accepts(node) || node.id === workload?.targetKey,
  );
  const needs = profile?.requires.join(" and ") ?? "the load";
  const targetIssue = fieldIssue("targetKey");
  const profileIssue = fieldIssue("profile");

  return (
    <section aria-labelledby="load-heading" className="flex flex-col gap-5">
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent"
        >
          <GaugeIcon className="size-4" strokeWidth={1.6} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="type-caption text-muted-foreground">Scenario</p>
          <h2
            id="load-heading"
            className="font-display text-[15px] leading-5 font-semibold"
          >
            Load
          </h2>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close load"
          onClick={onClose}
          className="shrink-0 self-start text-muted-foreground"
        >
          <XIcon />
        </Button>
      </div>

      {workload === null ? (
        <div className="flex flex-col gap-3">
          <p className="type-small text-muted-foreground">
            The scenario has no load, so the experiment receives no traffic. A
            load sends requests to one component once every component is
            healthy.
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={readOnly || profiles.length === 0}
            onClick={onAdd}
            className="self-start"
          >
            <GaugeIcon data-icon="inline-start" />
            Add load
          </Button>
        </div>
      ) : (
        // While an experiment runs, the disabled fieldset turns every field and button inside off.
        <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-5">
          <div className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor={targetId}>Target</FieldLabel>
              <Select
                value={workload.targetKey}
                items={targets.map((node) => ({
                  label: node.data.name,
                  value: node.id,
                }))}
                onValueChange={(value) =>
                  dispatch({
                    type: "workloadTargetChanged",
                    targetKey: value,
                  })
                }
              >
                <SelectTrigger id={targetId} className="w-full">
                  <SelectValue placeholder="Choose a component" />
                </SelectTrigger>
                <SelectContent
                  alignItemWithTrigger={false}
                  align="start"
                  className="nokey"
                >
                  {targets.map((node) => (
                    <SelectItem
                      key={node.id}
                      value={node.id}
                      disabled={!accepts(node)}
                    >
                      {node.data.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>
                {targets.length === 0
                  ? `Add a component that offers ${needs} to receive the traffic.`
                  : `Components that offer ${needs} can receive this load.`}
              </FieldDescription>
              {targetIssue && (
                <IssueNote
                  severity={targetIssue.severity}
                  message={targetIssue.message}
                />
              )}
            </Field>

            <Field>
              <FieldLabel htmlFor={profileId}>Profile</FieldLabel>
              <Select
                value={workload.profile}
                onValueChange={(value) => {
                  const next = profiles.find(
                    (candidate) => candidate.name === value,
                  );
                  if (next)
                    dispatch({ type: "workloadProfileChanged", profile: next });
                }}
              >
                <SelectTrigger id={profileId} className="w-full font-mono">
                  <SelectValue placeholder="Choose a profile" />
                </SelectTrigger>
                <SelectContent
                  alignItemWithTrigger={false}
                  align="start"
                  className="nokey"
                >
                  {profiles.map((candidate) => (
                    <SelectItem
                      key={candidate.name}
                      value={candidate.name}
                      className="font-mono"
                    >
                      {candidate.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {profileIssue && (
                <IssueNote
                  severity={profileIssue.severity}
                  message={profileIssue.message}
                />
              )}
            </Field>

            {profile?.parameters.map((parameter) => (
              <ParameterField
                key={`${workload.profile}-${parameter.name}`}
                parameter={parameter}
                value={workload.parameters[parameter.name]}
                issue={fieldIssue(parameter.name)}
                onChange={(value) =>
                  dispatch({
                    type: "workloadParameterChanged",
                    name: parameter.name,
                    value,
                  })
                }
              />
            ))}

            {profile?.parameterSums.map((sum) => {
              const allPresent = sum.fields.every(
                (name) => typeof workload.parameters[name] === "number",
              );
              const total = sum.fields.reduce(
                (acc, name) => acc + (workload.parameters[name] ?? 0),
                0,
              );
              const valid = allPresent && total === sum.target;
              return (
                <p
                  key={sum.fields.join("+")}
                  role="status"
                  className={cn(
                    "type-small font-mono tabular-nums",
                    valid ? "text-muted-foreground" : "text-destructive",
                  )}
                >
                  Total: {total} / {sum.target}
                </p>
              );
            })}

            {profile && (
              <div className="flex flex-col gap-2">
                <ParameterField
                  key={seedVersion}
                  parameter={profile.seed}
                  value={workload.seed}
                  issue={fieldIssue("seed")}
                  // The seed always has a value; an empty field keeps the last one until it settles.
                  onChange={(value) => {
                    if (value !== undefined)
                      dispatch({ type: "workloadSeedChanged", seed: value });
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    dispatch({
                      type: "workloadSeedChanged",
                      seed: randomSeed(profile.seed.max),
                    });
                    setSeedVersion((version) => version + 1);
                  }}
                  className="self-start text-muted-foreground"
                >
                  <DicesIcon data-icon="inline-start" />
                  New random seed
                </Button>
              </div>
            )}
          </div>

          {otherIssues.length > 0 && (
            <div className="flex flex-col gap-2">
              {otherIssues.map((issue) => (
                <IssueNote
                  key={`${issue.code}-${issue.field}`}
                  severity={issue.severity}
                  message={issue.message}
                />
              ))}
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            onClick={() => dispatch({ type: "workloadRemoved" })}
            className="self-start"
          >
            <Trash2Icon data-icon="inline-start" />
            Remove load
          </Button>
        </fieldset>
      )}
    </section>
  );
}
