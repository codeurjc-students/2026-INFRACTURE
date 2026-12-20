import { Trash2Icon, UnplugIcon, XIcon } from "lucide-react";
import { useId, type Dispatch } from "react";
import { Button } from "~/components/ui/button";
import { Field, FieldError, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import type { ComponentTemplateDTO } from "~/features/component-catalogue/model/ComponentTemplateDTO";
import type { ComponentTypeContractDTO } from "~/features/component-catalogue/model/ComponentTypeContractDTO";
import { cn } from "cn";
import {
  formatBackendTraffic,
  formatCounter,
  latestCounterAt,
  type BackendReading,
  type CounterReading,
} from "../execution-counters";
import { toneText, type StatusView } from "../execution-status";
import type { CanvasAction, ComponentNode } from "../graph-reducer";
import type { ValidationIssueDTO } from "../model/ValidationIssueDTO";
import ComponentIcon, { formatComponentType } from "./component-icon";
import IssueNote from "./issue-note";
import ParameterField from "./parameter-field";
import { StatusIcon } from "./status-icon";

// Same limit as the backend.
const NAME_MAX_LENGTH = 30;

function formatClock(at: string) {
  return new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

// One arrow of the selected node, ready to list: which way it goes, its port label and the other node.
export interface NodeConnection {
  id: string;
  outgoing: boolean;
  label: string;
  other: string;
  // Why it is an error (the contract no longer allows it, or it closes a cycle), or null.
  issue: string | null;
}

// The selected node's form. Every field comes from the component type's contract,
// and every edit is sent to the reducer through dispatch.
export default function NodeInspector({
  node,
  template,
  contract,
  issues,
  connections,
  runtime,
  response,
  counters = [],
  backends = [],
  readOnly,
  dispatch,
  onClose,
}: Readonly<{
  node: ComponentNode;
  template: ComponentTemplateDTO | undefined;
  contract: ComponentTypeContractDTO | undefined;
  issues: ValidationIssueDTO[];
  connections: NodeConnection[];
  // What Docker says about the node, what it answered and the counters it published while running.
  runtime: StatusView | null;
  response: string | null;
  counters?: CounterReading[];
  backends?: BackendReading[];
  // An experiment holds the scenario: the form shows the values but changes nothing.
  readOnly: boolean;
  dispatch: Dispatch<CanvasAction>;
  onClose: () => void;
}>) {
  const nameId = useId();
  const profileId = useId();
  const responseId = useId();
  const countersId = useId();
  const backendsId = useId();
  const { data } = node;
  const profiles = contract?.profiles ?? [];
  const profile = profiles.find((candidate) => candidate.name === data.profile);
  // The issue of one field, shown under that field.
  const fieldIssue = (field: string) =>
    issues.find((issue) => issue.field === field);
  // Issues that belong to no visible field, shown at the end.
  const otherIssues = issues.filter(
    (issue) =>
      issue.field !== "profile" &&
      !profile?.parameters.some((parameter) => parameter.name === issue.field),
  );
  const nameError = data.name.trim() ? undefined : "Enter a name.";
  const profileIssue = fieldIssue("profile");
  const expectsHttpResponse = profile
    ? profile.capabilities.includes("HTTP")
    : data.type === "HTTP_SERVICE";
  const countersUpdatedAt = latestCounterAt(counters, backends);

  return (
    <section
      aria-labelledby="inspector-heading"
      className="flex flex-col gap-5"
    >
      <div className="flex min-w-0 items-center gap-3">
        <ComponentIcon type={data.type} className="h-14 w-16.5" />
        <div className="min-w-0 flex-1">
          <p className="truncate type-caption text-muted-foreground">
            {template?.name ?? formatComponentType(data.type)}
          </p>
          <h2
            id="inspector-heading"
            className="line-clamp-2 font-display text-xl leading-[1.15] font-[640] tracking-[-0.02em] [overflow-wrap:anywhere]"
          >
            {data.name.trim() || "Unnamed component"}
          </h2>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close configuration"
          onClick={onClose}
          className="shrink-0 self-start text-muted-foreground"
        >
          <XIcon />
        </Button>
      </div>

      {!template && (
        <p className="rounded-lg border bg-muted/40 px-3 py-2 type-small text-muted-foreground">
          Disabled in catalogue — existing nodes stay visible and editable, but
          Run is blocked until an administrator re-enables this template or you
          remove the component.
        </p>
      )}

      {runtime && (
        <section
          aria-labelledby="runtime-heading"
          className="flex flex-col gap-2"
        >
          <h3 id="runtime-heading" className="text-sm font-medium">
            In the experiment
          </h3>
          <p
            className={cn(
              "flex items-center gap-1.5 text-sm font-[520]",
              toneText[runtime.tone],
            )}
          >
            <StatusIcon tone={runtime.tone} />
            {runtime.label}
          </p>
          {response && (
            <figure
              aria-labelledby={responseId}
              className="flex flex-col gap-1"
            >
              <figcaption
                id={responseId}
                className="type-caption text-muted-foreground"
              >
                Response
              </figcaption>
              <pre className="overflow-x-auto rounded-lg bg-background px-2.5 py-2 font-mono text-xs leading-4 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {response}
              </pre>
            </figure>
          )}
          {!response && expectsHttpResponse && (
            <p className="type-small text-muted-foreground">
              No response yet. The backend asks the service once it is running,
              and only when the backend itself runs in Docker.
            </p>
          )}
          {counters.length > 0 && (
            <figure
              aria-labelledby={countersId}
              className="flex flex-col gap-1"
            >
              <figcaption className="flex items-baseline justify-between gap-2 type-caption text-muted-foreground">
                <span id={countersId}>Counters</span>
                {countersUpdatedAt && (
                  <time dateTime={countersUpdatedAt} className="tabular-nums">
                    Updated {formatClock(countersUpdatedAt)}
                  </time>
                )}
              </figcaption>
              <dl className="flex flex-col gap-1 rounded-lg bg-background px-2.5 py-2 font-mono text-xs leading-4">
                {counters.map((counter) => (
                  <div
                    key={counter.name}
                    className="flex justify-between gap-3"
                  >
                    <dt className="text-muted-foreground">{counter.label}</dt>
                    <dd className="tabular-nums">{formatCounter(counter)}</dd>
                  </div>
                ))}
              </dl>
            </figure>
          )}
          {backends.length > 0 && (
            <figure
              aria-labelledby={backendsId}
              className="flex flex-col gap-1"
            >
              <figcaption
                id={backendsId}
                className="type-caption text-muted-foreground"
              >
                Backends
              </figcaption>
              <ul className="flex flex-col gap-1.5 rounded-lg bg-background px-2.5 py-2 font-mono text-xs leading-4">
                {backends.map((backend) => (
                  <li
                    key={backend.key}
                    className="flex items-baseline justify-between gap-2"
                  >
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="truncate text-muted-foreground">
                        {backend.label}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 font-semibold",
                          backend.state === "UP" && "text-healthy-text",
                          backend.state === "DOWN" && "text-destructive",
                          backend.state === null && "text-muted-foreground",
                        )}
                      >
                        {backend.state ?? "No reading"}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatBackendTraffic(backend)}
                    </span>
                  </li>
                ))}
              </ul>
            </figure>
          )}
        </section>
      )}

      {/* While an experiment runs, the disabled fieldset turns every field and button inside off. */}
      <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-col gap-4">
          <Field data-invalid={Boolean(nameError) || undefined}>
            <FieldLabel htmlFor={nameId}>Name</FieldLabel>
            <Input
              id={nameId}
              value={data.name}
              maxLength={NAME_MAX_LENGTH}
              aria-invalid={Boolean(nameError) || undefined}
              onChange={(event) =>
                dispatch({
                  type: "renamed",
                  key: node.id,
                  name: event.target.value,
                })
              }
            />
            {nameError && <FieldError>{nameError}</FieldError>}
          </Field>

          {profiles.length > 0 && (
            <Field>
              <FieldLabel htmlFor={profileId}>Profile</FieldLabel>
              <Select
                value={data.profile ?? null}
                onValueChange={(value) => {
                  const next = profiles.find(
                    (candidate) => candidate.name === value,
                  );
                  if (next)
                    dispatch({
                      type: "profileChanged",
                      key: node.id,
                      profile: next,
                    });
                }}
              >
                <SelectTrigger id={profileId} className="w-full font-mono">
                  <SelectValue placeholder="Choose a profile" />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false} align="start">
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
          )}

          {profile?.parameters.map((parameter) => (
            <ParameterField
              key={`${node.id}-${data.profile}-${parameter.name}`}
              parameter={parameter}
              value={data.parameters[parameter.name]}
              issue={fieldIssue(parameter.name)}
              onChange={(value) =>
                dispatch({
                  type: "parameterChanged",
                  key: node.id,
                  name: parameter.name,
                  value,
                })
              }
            />
          ))}
          {profile?.parameters.length === 0 && (
            <p className="type-small text-muted-foreground">
              {`The ${profile.name} profile has no parameters to set.`}
            </p>
          )}
        </div>

        {/* Connections: the keyboard and touch way to see and remove arrows. */}
        {(connections.length > 0 || (profile?.ports.length ?? 0) > 0) && (
          <section
            aria-labelledby="connections-heading"
            className="flex flex-col gap-2"
          >
            <h3 id="connections-heading" className="text-sm font-medium">
              Connections
            </h3>
            {connections.length === 0 ? (
              <p className="type-small text-muted-foreground">
                Drag from a port on the node to a component that it can use.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {connections.map((connection) => {
                  const text = connection.outgoing
                    ? `${connection.label} → ${connection.other}`
                    : `${connection.other} → ${connection.label}`;
                  return (
                    <li key={connection.id} className="flex flex-col gap-1">
                      <span className="flex min-w-0 items-center justify-between gap-2">
                        <span className="truncate text-sm">{text}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove connection ${text}`}
                          title="Remove connection"
                          onClick={() =>
                            dispatch({
                              type: "disconnected",
                              id: connection.id,
                            })
                          }
                          className="shrink-0 text-muted-foreground"
                        >
                          <UnplugIcon />
                        </Button>
                      </span>
                      {connection.issue && (
                        <IssueNote
                          severity="ERROR"
                          message={connection.issue}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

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
          onClick={() => dispatch({ type: "removed", key: node.id })}
          className="self-start"
        >
          <Trash2Icon data-icon="inline-start" />
          Delete component
        </Button>
      </fieldset>
    </section>
  );
}
