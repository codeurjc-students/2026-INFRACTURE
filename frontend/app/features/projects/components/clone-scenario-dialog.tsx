import {
  CheckIcon,
  CircleAlertIcon,
  GlobeIcon,
  HistoryIcon,
  LockIcon,
  MinusIcon,
  PlusIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useNavigate } from "react-router";
import Notice from "~/components/notice";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { getGraph } from "~/features/scenario-canvas/api/graph-service";
import { HttpError } from "~/shared/api/api-fetch";
import { getAllProjects } from "../api/project-service";
import { cloneScenario, getAllScenarios } from "../api/scenario-service";
import {
  codePointLength,
  defaultCopyName,
  loginRedirectPath,
} from "../clone-scenario";
import {
  DESCRIPTION_MAX_LENGTH,
  detailsErrorMessage,
  NAME_MAX_LENGTH,
} from "../details-form-data";
import type { ProjectDTO, ProjectVisibility } from "../model/ProjectDTO";
import type { ScenarioDTO } from "../model/ScenarioDTO";
import { CloneCityBlock, MOST_BUILDINGS } from "./project-block";
import "./clone-scenario-dialog.css";

const NEW_PROJECT = "new";
const NAME_COUNTER_FROM = NAME_MAX_LENGTH - 4;
const DESC_COUNTER_FROM = DESCRIPTION_MAX_LENGTH - 20;

export interface CloneScenarioDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "clone" | "duplicate";
  sourceProject: Pick<ProjectDTO, "id" | "name"> & {
    visibility?: ProjectVisibility;
  };
  sourceScenario: Pick<ScenarioDTO, "id" | "name" | "description">;
  sourceComponentCount: number;
  returnTo: string;
  hasUnsavedChanges?: boolean;
}

function cloneErrorDetail(error: unknown): string {
  if (error instanceof HttpError) {
    if (error.status === 404) {
      return "The scenario or destination project is no longer available.";
    }
    if (error.status === 409 || error.status === 400) {
      return error.message;
    }
  }
  return detailsErrorMessage(error);
}

export default function CloneScenarioDialog({
  open,
  onOpenChange,
  mode,
  sourceProject,
  sourceScenario,
  sourceComponentCount,
  returnTo,
  hasUnsavedChanges = false,
}: Readonly<CloneScenarioDialogProps>) {
  const navigate = useNavigate();
  const baseId = useId();
  const radioName = `${baseId}-dest`;
  const defaultDest =
    mode === "duplicate" ? String(sourceProject.id) : NEW_PROJECT;

  const [projects, setProjects] = useState<ProjectDTO[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [floorsByProject, setFloorsByProject] = useState<
    Record<number, number[]>
  >({});

  const [dest, setDest] = useState<string>(defaultDest);
  const [scenarioName, setScenarioName] = useState(() =>
    defaultCopyName(sourceScenario.name, mode === "duplicate"),
  );
  const [nameTouched, setNameTouched] = useState(false);
  const [scenarioDesc, setScenarioDesc] = useState(
    sourceScenario.description ?? "",
  );
  const [scenarioDescOpen, setScenarioDescOpen] = useState(false);

  const [projectName, setProjectName] = useState(sourceProject.name);
  const [projectDesc, setProjectDesc] = useState("");
  const [projectDescOpen, setProjectDescOpen] = useState(false);

  const [scenarioNameError, setScenarioNameError] = useState<string | null>(
    null,
  );
  const [projectNameError, setProjectNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  // Reset form state whenever the dialog opens for a scenario.
  useEffect(() => {
    if (!open) {
      return;
    }
    const initialDest =
      mode === "duplicate" ? String(sourceProject.id) : NEW_PROJECT;
    setDest(initialDest);
    setScenarioName(defaultCopyName(sourceScenario.name, mode === "duplicate"));
    setNameTouched(false);
    setScenarioDesc(sourceScenario.description ?? "");
    setScenarioDescOpen(false);
    setProjectName(sourceProject.name);
    setProjectDesc("");
    setProjectDescOpen(false);
    setScenarioNameError(null);
    setProjectNameError(null);
    setSubmitError(null);

    let active = true;
    setLoadingProjects(true);
    setProjectsError(null);
    getAllProjects().then(
      (loaded) => {
        if (!active) return;
        setProjects(loaded);
        setLoadingProjects(false);
      },
      (error) => {
        if (!active) return;
        if (error instanceof HttpError && error.status === 401) {
          onOpenChange(false);
          void navigate(loginRedirectPath(returnTo));
          return;
        }
        setProjectsError("Could not load your projects.");
        setLoadingProjects(false);
      },
    );
    return () => {
      active = false;
    };
  }, [
    open,
    mode,
    sourceProject.id,
    sourceProject.name,
    sourceScenario.id,
    sourceScenario.name,
    sourceScenario.description,
    returnTo,
    navigate,
    onOpenChange,
  ]);

  const selectedProject =
    dest === NEW_PROJECT
      ? null
      : (projects.find((project) => String(project.id) === dest) ?? null);
  const selectedProjectId = selectedProject?.id ?? null;
  // Fall back to the known sourceProject while own projects are loading (or if that load fails) so a public
  // target warning is never omitted when duplicating into the current public project.
  const fallbackTarget =
    selectedProject ??
    (dest === String(sourceProject.id) ? sourceProject : null);

  // Lazily load building heights for the selected existing project once per project id.
  useEffect(() => {
    if (!open || selectedProjectId === null) {
      return;
    }
    if (floorsByProject[selectedProjectId] !== undefined) {
      return;
    }
    let active = true;
    const pid = String(selectedProjectId);
    void getAllScenarios(pid)
      .then((scenarios) =>
        Promise.all(
          scenarios
            .slice(0, MOST_BUILDINGS - 1)
            .map((item) => getGraph(pid, String(item.id)).catch(() => null)),
        ),
      )
      .then(
        (graphs) => {
          if (!active) return;
          setFloorsByProject((current) => ({
            ...current,
            [selectedProjectId]: graphs.map(
              (graph) => graph?.components.length ?? 0,
            ),
          }));
        },
        () => {
          if (!active) return;
          setFloorsByProject((current) => ({
            ...current,
            [selectedProjectId]: [],
          }));
        },
      );
    return () => {
      active = false;
    };
  }, [open, selectedProjectId, floorsByProject]);

  function handleDestChange(nextDest: string) {
    setDest(nextDest);
    setProjectNameError(null);
    setSubmitError(null);
    if (!nameTouched) {
      setScenarioName(
        defaultCopyName(
          sourceScenario.name,
          nextDest === String(sourceProject.id),
        ),
      );
      setScenarioNameError(null);
    }
  }

  function handleOpenChange(next: boolean) {
    if (!submittingRef.current) {
      onOpenChange(next);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current) {
      return;
    }

    const trimmedScenario = scenarioName.trim();
    const trimmedProject = projectName.trim();
    let hasError = false;

    if (!trimmedScenario) {
      setScenarioNameError("Enter a scenario name.");
      hasError = true;
    } else if (codePointLength(trimmedScenario) > NAME_MAX_LENGTH) {
      setScenarioNameError(
        `Scenario name must contain at most ${NAME_MAX_LENGTH} characters.`,
      );
      hasError = true;
    } else {
      setScenarioNameError(null);
    }

    if (dest === NEW_PROJECT) {
      if (!trimmedProject) {
        setProjectNameError("Enter a project name.");
        hasError = true;
      } else if (codePointLength(trimmedProject) > NAME_MAX_LENGTH) {
        setProjectNameError(
          `Project name must contain at most ${NAME_MAX_LENGTH} characters.`,
        );
        hasError = true;
      } else {
        setProjectNameError(null);
      }
    } else {
      setProjectNameError(null);
    }

    if (hasError) {
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);

    const payload =
      dest === NEW_PROJECT
        ? {
            newProjectName: trimmedProject,
            newProjectDescription: projectDesc.trim() || null,
            name: trimmedScenario,
            description: scenarioDesc.trim(),
          }
        : {
            targetProjectId: Number(dest),
            name: trimmedScenario,
            description: scenarioDesc.trim(),
          };

    try {
      const created = await cloneScenario(
        String(sourceProject.id),
        String(sourceScenario.id),
        payload,
      );
      submittingRef.current = false;
      setSubmitting(false);
      onOpenChange(false);
      void navigate(
        `/projects/${created.projectId}/scenarios/${created.scenario.id}`,
      );
    } catch (error) {
      submittingRef.current = false;
      setSubmitting(false);
      if (error instanceof HttpError && error.status === 401) {
        onOpenChange(false);
        void navigate(loginRedirectPath(returnTo));
        return;
      }
      setSubmitError(cloneErrorDetail(error));
    }
  }

  const title = mode === "duplicate" ? "Duplicate scenario" : "Clone scenario";
  const actionLabel = mode === "duplicate" ? "Duplicate" : "Clone";
  const pendingLabel = mode === "duplicate" ? "Duplicating…" : "Cloning…";

  const existingFloors =
    selectedProjectId !== null ? (floorsByProject[selectedProjectId] ?? []) : [];
  const targetTitle = fallbackTarget
    ? fallbackTarget.name
    : projectName.trim() || "New project";
  const isPublicTarget = fallbackTarget?.visibility === "PUBLIC";

  const scenNameLen = codePointLength(scenarioName);
  const projNameLen = codePointLength(projectName);
  const scenDescLen = codePointLength(scenarioDesc);
  const projDescLen = codePointLength(projectDesc);

  const scenarioNameId = `${baseId}-sname`;
  const scenarioNameErrorId = `${baseId}-sname-err`;
  const scenarioDescId = `${baseId}-sdesc`;
  const projectNameId = `${baseId}-pname`;
  const projectNameErrorId = `${baseId}-pname-err`;
  const projectDescId = `${baseId}-pdesc`;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="clone-modal nokey">
        <form onSubmit={(event) => void handleSubmit(event)} noValidate>
          <header className="clone-modal-head">
            <DialogTitle className="font-display text-[18px] leading-6 font-[650]">
              {title}
            </DialogTitle>
          </header>

          <div className="clone-modal-grid">
            <div className="clone-modal-form">
              <fieldset className="min-w-0 border-0 p-0">
                <legend className="type-small font-medium text-muted-foreground">
                  Copy to
                </legend>
                <div className="clone-dest-list">
                  <div
                    className="clone-dest-row"
                    data-selected={dest === NEW_PROJECT}
                  >
                    <input
                      type="radio"
                      name={radioName}
                      value={NEW_PROJECT}
                      checked={dest === NEW_PROJECT}
                      onChange={() => handleDestChange(NEW_PROJECT)}
                      aria-label="New private project"
                    />
                    {dest === NEW_PROJECT ? (
                      <div className="clone-dest-new">
                        <div className="flex items-center gap-1.5 type-caption text-muted-foreground">
                          <LockIcon aria-hidden="true" className="size-3" />
                          <span>New private project</span>
                          {projNameLen >= NAME_COUNTER_FROM && (
                            <span
                              aria-hidden="true"
                              className="ml-auto font-mono tabular-nums"
                            >
                              {projNameLen}/{NAME_MAX_LENGTH}
                            </span>
                          )}
                        </div>
                        <label htmlFor={projectNameId} className="sr-only">
                          Project name
                        </label>
                        <input
                          id={projectNameId}
                          type="text"
                          value={projectName}
                          maxLength={NAME_MAX_LENGTH}
                          aria-invalid={projectNameError !== null}
                          aria-describedby={
                            projectNameError ? projectNameErrorId : undefined
                          }
                          onChange={(event) => {
                            setProjectName(event.target.value);
                            setProjectNameError(null);
                          }}
                          placeholder="Project name"
                          autoComplete="off"
                          className="clone-dest-bare"
                        />
                        {projectNameError && (
                          <p
                            id={projectNameErrorId}
                            role="alert"
                            className="relative z-10 flex items-center gap-1 type-caption text-destructive"
                          >
                            <CircleAlertIcon
                              aria-hidden="true"
                              className="size-3.5 shrink-0"
                            />
                            {projectNameError}
                          </p>
                        )}
                        <div className="relative z-10 flex flex-col gap-1.5">
                          <button
                            type="button"
                            aria-expanded={projectDescOpen}
                            aria-controls={projectDescId}
                            onClick={() =>
                              setProjectDescOpen((current) => !current)
                            }
                            className="flex items-center gap-1.5 rounded-sm text-left type-small text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-fine:hover:text-foreground"
                          >
                            {projectDescOpen ? (
                              <MinusIcon
                                aria-hidden="true"
                                className="size-3.5 shrink-0"
                              />
                            ) : (
                              <PlusIcon
                                aria-hidden="true"
                                className="size-3.5 shrink-0"
                              />
                            )}
                            <span className="font-medium">Description</span>
                            {!projectDescOpen && projectDesc.trim() && (
                              <span className="truncate text-muted-foreground/70">
                                {projectDesc.trim()}
                              </span>
                            )}
                            {projectDescOpen &&
                              projDescLen >= DESC_COUNTER_FROM && (
                                <span
                                  aria-hidden="true"
                                  className="ml-auto font-mono type-caption tabular-nums"
                                >
                                  {projDescLen}/{DESCRIPTION_MAX_LENGTH}
                                </span>
                              )}
                          </button>
                          {projectDescOpen && (
                            <Textarea
                              id={projectDescId}
                              rows={2}
                              maxLength={DESCRIPTION_MAX_LENGTH}
                              value={projectDesc}
                              onChange={(event) =>
                                setProjectDesc(event.target.value)
                              }
                              aria-label="Project description"
                              placeholder="What this project explores"
                              className="min-h-14 resize-none"
                            />
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="clone-dest-line">
                        <PlusIcon
                          aria-hidden="true"
                          className="size-3.5 shrink-0"
                        />
                        <span className="truncate">New private project</span>
                      </div>
                    )}
                  </div>

                  <div className="clone-dest-scroll">
                    {loadingProjects && projects.length === 0 && (
                      <p className="flex items-center gap-2 px-2.5 py-2 type-caption text-muted-foreground">
                        <Spinner className="size-3.5" />
                        Loading projects…
                      </p>
                    )}
                    {projectsError && (
                      <p className="px-2.5 py-2 type-caption text-muted-foreground">
                        {projectsError}
                      </p>
                    )}
                    {projects.map((project) => {
                      const value = String(project.id);
                      const selected = dest === value;
                      const isPublic = project.visibility === "PUBLIC";
                      return (
                        <div
                          key={project.id}
                          className="clone-dest-row"
                          data-selected={selected}
                        >
                          <input
                            type="radio"
                            name={radioName}
                            value={value}
                            checked={selected}
                            onChange={() => handleDestChange(value)}
                            aria-label={`${project.name}, ${isPublic ? "public" : "private"}`}
                          />
                          <div className="clone-dest-line">
                            {isPublic ? (
                              <GlobeIcon
                                aria-hidden="true"
                                className="size-3.5 shrink-0"
                              />
                            ) : (
                              <LockIcon
                                aria-hidden="true"
                                className="size-3.5 shrink-0"
                              />
                            )}
                            <span className="truncate">{project.name}</span>
                            {selected && (
                              <CheckIcon
                                aria-hidden="true"
                                className="ml-auto size-3.5 shrink-0"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </fieldset>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor={scenarioNameId}
                    className="type-small font-medium text-muted-foreground"
                  >
                    Scenario name
                  </label>
                  {scenNameLen >= NAME_COUNTER_FROM && (
                    <span
                      aria-hidden="true"
                      className="font-mono type-caption text-muted-foreground tabular-nums"
                    >
                      {scenNameLen}/{NAME_MAX_LENGTH}
                    </span>
                  )}
                </div>
                <Input
                  id={scenarioNameId}
                  type="text"
                  value={scenarioName}
                  maxLength={NAME_MAX_LENGTH}
                  aria-invalid={scenarioNameError !== null}
                  aria-describedby={
                    scenarioNameError ? scenarioNameErrorId : undefined
                  }
                  onChange={(event) => {
                    setScenarioName(event.target.value);
                    setNameTouched(true);
                    setScenarioNameError(null);
                  }}
                  autoComplete="off"
                />
                {scenarioNameError && (
                  <p
                    id={scenarioNameErrorId}
                    role="alert"
                    className="flex items-center gap-1 type-caption text-destructive"
                  >
                    <CircleAlertIcon
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                    />
                    {scenarioNameError}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  aria-expanded={scenarioDescOpen}
                  aria-controls={scenarioDescId}
                  onClick={() => setScenarioDescOpen((current) => !current)}
                  className="flex items-center gap-1.5 rounded-sm text-left type-small text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-fine:hover:text-foreground"
                >
                  {scenarioDescOpen ? (
                    <MinusIcon
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                    />
                  ) : (
                    <PlusIcon
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                    />
                  )}
                  <span className="font-medium">Description</span>
                  {!scenarioDescOpen && scenarioDesc.trim() && (
                    <span className="truncate text-muted-foreground/70">
                      {scenarioDesc.trim()}
                    </span>
                  )}
                  {scenarioDescOpen && scenDescLen >= DESC_COUNTER_FROM && (
                    <span
                      aria-hidden="true"
                      className="ml-auto font-mono type-caption tabular-nums"
                    >
                      {scenDescLen}/{DESCRIPTION_MAX_LENGTH}
                    </span>
                  )}
                </button>
                {scenarioDescOpen && (
                  <Textarea
                    id={scenarioDescId}
                    rows={2}
                    maxLength={DESCRIPTION_MAX_LENGTH}
                    value={scenarioDesc}
                    onChange={(event) => setScenarioDesc(event.target.value)}
                    aria-label="Scenario description"
                    placeholder="What this scenario tests"
                    className="min-h-14 resize-none"
                  />
                )}
              </div>
            </div>

            <figure className="clone-plot">
              <CloneCityBlock
                existingFloors={existingFloors}
                copyFloors={sourceComponentCount}
                copyLabel={scenarioName}
                animateKey={dest}
              />
              <figcaption aria-live="polite">
                <b className="max-w-full truncate type-body font-semibold text-foreground">
                  {targetTitle}
                </b>
                {isPublicTarget && (
                  <span className="inline-flex items-center gap-1.5 type-caption text-degraded-text">
                    <TriangleAlertIcon
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                    />
                    Public · visible on Discover
                  </span>
                )}
              </figcaption>
            </figure>
          </div>

          {submitError && (
            <div className="px-5 pt-3 sm:px-[22px]">
              <Notice
                title={
                  mode === "duplicate"
                    ? "Could not duplicate scenario"
                    : "Could not clone scenario"
                }
                detail={submitError}
              />
            </div>
          )}

          <footer className="clone-modal-foot">
            {hasUnsavedChanges && (
              <span className="mr-auto inline-flex items-center gap-1.5 type-caption text-muted-foreground">
                <HistoryIcon aria-hidden="true" className="size-3.5 shrink-0" />
                Saved revision only
              </span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={submitting}
              onClick={() => handleOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting}
              aria-busy={submitting}
              className="min-w-20"
            >
              {submitting ? (
                <>
                  <Spinner data-icon="inline-start" />
                  {pendingLabel}
                </>
              ) : (
                actionLabel
              )}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
