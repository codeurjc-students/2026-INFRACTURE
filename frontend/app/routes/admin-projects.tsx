import type { Route } from "./+types/admin-projects";
import { ArrowUpDownIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Form,
  Link,
  useNavigate,
  useNavigation,
  useRevalidator,
} from "react-router";
import PagedList from "~/components/paged-list";
import { Button, buttonVariants } from "~/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "~/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { loadAsAdmin } from "~/features/admin/admin-loader";
import {
  deleteAdminProject,
  getAdminProjectDeletions,
  getAdminProjects,
  type AdminProjectSort,
  type AdminProjectVisibilityFilter,
} from "~/features/admin/api/admin-project-service";
import AdminPage from "~/features/admin/components/admin-page";
import { AdminForbiddenSection } from "~/features/admin/components/admin-project-error";
import AdminProjectRow from "~/features/admin/components/admin-project-row";
import PendingDeletions from "~/features/projects/components/pending-deletions";
import { detailsErrorMessage } from "~/features/projects/details-form-data";
import { HttpError } from "~/shared/api/api-fetch";

const SORT_LABELS: Record<AdminProjectSort, string> = {
  recent: "Newest projects",
  name: "Name (A–Z)",
};

const VISIBILITY_LABELS: Record<AdminProjectVisibilityFilter, string> = {
  ALL: "All visibilities",
  PRIVATE: "Private",
  PUBLIC: "Public",
};

const SEARCH_DEBOUNCE_MS = 220;

export function parseAdminProjectSort(value: string | null): AdminProjectSort {
  return value === "name" ? "name" : "recent";
}

export function parseAdminProjectVisibility(
  value: string | null,
): AdminProjectVisibilityFilter {
  if (value === "PRIVATE" || value === "PUBLIC") {
    return value;
  }
  return "ALL";
}

export function adminProjectsPath(
  q: string,
  visibility: AdminProjectVisibilityFilter,
  sort: AdminProjectSort,
) {
  const params = new URLSearchParams();
  const trimmed = q.trim();
  if (trimmed) {
    params.set("q", trimmed);
  }
  if (visibility !== "ALL") {
    params.set("visibility", visibility);
  }
  if (sort !== "recent") {
    params.set("sort", sort);
  }
  const search = params.toString();
  return search ? `/admin/projects?${search}` : "/admin/projects";
}

export function meta() {
  return [{ title: "Project administration | Infracture" }];
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  return loadAsAdmin(request, async () => {
    const url = new URL(request.url);
    const q = url.searchParams.get("q")?.trim() ?? "";
    const visibility = parseAdminProjectVisibility(
      url.searchParams.get("visibility"),
    );
    const sort = parseAdminProjectSort(url.searchParams.get("sort"));
    const [projects, deletions] = await Promise.all([
      getAdminProjects({ page: 0, q, visibility, sort }),
      getAdminProjectDeletions(),
    ]);
    return { projects, deletions, q, visibility, sort };
  });
}

export async function clientAction({ request }: Route.ClientActionArgs) {
  const formData = await request.formData();
  if (formData.get("intent") !== "delete-project") {
    return null;
  }
  const projectId = String(formData.get("projectId") ?? "");
  try {
    await deleteAdminProject(projectId);
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 404)) {
      return { deletionError: detailsErrorMessage(error) };
    }
  }
  return null;
}

function AdminProjectsPage({
  children,
  showNav = true,
}: {
  children: React.ReactNode;
  showNav?: boolean;
}) {
  return (
    <AdminPage
      title="Project administration"
      description="Inspect public and private projects across accounts. Unpublish public projects or remove projects and scenarios through recoverable deletion without editing designs or accessing execution history."
      showNav={showNav}
    >
      {children}
    </AdminPage>
  );
}

export function ErrorBoundary() {
  const revalidator = useRevalidator();

  return (
    <AdminProjectsPage>
      <section className="flex flex-col items-start gap-4 rounded-xl border bg-card p-5 sm:p-8">
        <h2 className="type-page-title">Projects unavailable</h2>
        <p
          role="alert"
          className="max-w-[52ch] type-body text-muted-foreground"
        >
          Project administration could not be loaded. Try again in a moment.
        </p>
        <Button
          type="button"
          size="lg"
          className="px-4"
          onClick={() => revalidator.revalidate()}
          disabled={revalidator.state === "loading"}
        >
          {revalidator.state === "loading" ? "Loading…" : "Try again"}
        </Button>
      </section>
    </AdminProjectsPage>
  );
}

export default function AdminProjectsRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const navigate = useNavigate();
  const navigation = useNavigation();
  const loading =
    navigation.state === "loading" &&
    navigation.location?.pathname === "/admin/projects";
  const leaving =
    navigation.state === "loading" &&
    navigation.location?.pathname !== "/admin/projects";

  const initialQ = loaderData.forbidden ? "" : loaderData.q;
  const [searchValue, setSearchValue] = useState(initialQ);
  const [prevQ, setPrevQ] = useState(initialQ);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (initialQ !== prevQ) {
    setPrevQ(initialQ);
    setSearchValue(initialQ);
  }

  // A pending search would cancel the navigation to another page, so it is dropped when one starts.
  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) {
        clearTimeout(debounceRef.current);
      }
    };
  }, [leaving]);

  if (loaderData.forbidden) {
    return (
      <AdminForbiddenSection
        title="Project administration"
        description="Inspect public and private projects across accounts."
        message="You do not have permission to access project administration."
      />
    );
  }

  const { currentUser, projects, deletions, q, visibility, sort } = loaderData;
  const total = projects.page.totalElements;
  const firstPageIds = projects.content.map((item) => item.id).join(",");
  const hasFilters = q.length > 0 || visibility !== "ALL" || sort !== "recent";

  function updateQuery(
    nextQ: string,
    nextVisibility: AdminProjectVisibilityFilter,
    nextSort: AdminProjectSort,
  ) {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    void navigate(adminProjectsPath(nextQ, nextVisibility, nextSort), {
      replace: true,
    });
  }

  function handleSearchChange(nextValue: string) {
    setSearchValue(nextValue);
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      void navigate(adminProjectsPath(nextValue, visibility, sort), {
        replace: true,
      });
    }, SEARCH_DEBOUNCE_MS);
  }

  return (
    <AdminProjectsPage>
      <PendingDeletions
        deletions={deletions}
        loadDeletions={getAdminProjectDeletions}
        formatName={(item) => `${item.name} (@${item.ownerUsername})`}
        retryTarget={(item) => ({
          action: "/admin/projects",
          fields: {
            intent: "delete-project",
            projectId: String(item.id),
          },
        })}
      />

      <Form
        method="get"
        action="/admin/projects"
        onSubmit={(event) => {
          event.preventDefault();
          updateQuery(searchValue, visibility, sort);
        }}
        className="mb-6 flex flex-col gap-2.5 lg:flex-row lg:items-center"
      >
        <InputGroup className="h-10 flex-1 rounded-xl bg-card">
          <InputGroupAddon align="inline-start" className="pl-3">
            {loading ? (
              <Spinner className="size-4" />
            ) : (
              <SearchIcon aria-hidden="true" className="size-4" />
            )}
          </InputGroupAddon>
          <InputGroupInput
            id="admin-projects-search"
            name="q"
            type="search"
            aria-label="Search projects"
            value={searchValue}
            onChange={(event) => handleSearchChange(event.target.value)}
            placeholder="Search by project name, description or owner…"
            className="h-10"
          />
          {searchValue.length > 0 && (
            <InputGroupAddon align="inline-end" className="pr-2">
              <InputGroupButton
                aria-label="Clear search"
                size="icon-xs"
                onClick={() => {
                  setSearchValue("");
                  updateQuery("", visibility, sort);
                }}
              >
                <XIcon className="size-3.5" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:flex">
          <Select
            value={visibility}
            items={VISIBILITY_LABELS}
            onValueChange={(nextVisibility) => {
              if (nextVisibility && nextVisibility !== visibility) {
                updateQuery(searchValue, nextVisibility, sort);
              }
            }}
          >
            <SelectTrigger
              aria-label="Filter by visibility"
              className="h-10 w-full rounded-xl bg-card px-3 lg:w-44 data-[size=default]:h-10"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" alignItemWithTrigger={false}>
              <SelectItem value="ALL">{VISIBILITY_LABELS.ALL}</SelectItem>
              <SelectItem value="PRIVATE">
                {VISIBILITY_LABELS.PRIVATE}
              </SelectItem>
              <SelectItem value="PUBLIC">{VISIBILITY_LABELS.PUBLIC}</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={sort}
            items={SORT_LABELS}
            onValueChange={(nextSort) => {
              if (nextSort && nextSort !== sort) {
                updateQuery(searchValue, visibility, nextSort);
              }
            }}
          >
            <SelectTrigger
              aria-label="Sort projects"
              className="h-10 w-full rounded-xl bg-card px-3 lg:w-48 data-[size=default]:h-10"
            >
              <span className="flex min-w-0 items-center gap-2">
                <ArrowUpDownIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent align="end" alignItemWithTrigger={false}>
              <SelectItem value="recent">{SORT_LABELS.recent}</SelectItem>
              <SelectItem value="name">{SORT_LABELS.name}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </Form>

      {total === 0 ? (
        <section className="flex flex-col items-start gap-3.5 rounded-xl border bg-card p-5 sm:p-8">
          <h2 className="type-page-title">
            {hasFilters ? "No matching projects" : "No projects yet"}
          </h2>
          <p className="max-w-[52ch] type-body text-muted-foreground">
            {hasFilters
              ? "No projects matched the current filters. Try another search or clear the filters."
              : "No user projects exist yet."}
          </p>
          {hasFilters && (
            <Link
              to="/admin/projects"
              className={buttonVariants({ variant: "outline" })}
            >
              Clear filters
            </Link>
          )}
        </section>
      ) : (
        <div>
          <div
            aria-hidden="true"
            className="hidden items-center gap-4 rounded-t-xl border border-b-0 bg-muted/40 px-5 py-2.5 type-caption font-medium text-muted-foreground md:grid md:grid-cols-[minmax(0,1.4fr)_minmax(0,0.9fr)_8.5rem_6.5rem]"
          >
            <span>Project</span>
            <span>Owner</span>
            <span>Visibility</span>
            <span className="justify-self-end">Actions</span>
          </div>
          <PagedList
            key={`${q}|${visibility}|${sort}|${total}|${firstPageIds}`}
            initialPage={projects}
            loadPage={(page) =>
              getAdminProjects({ page, q, visibility, sort })
            }
            noun="projects"
            listClassName="divide-y overflow-hidden rounded-xl border bg-card md:rounded-t-none"
            renderItem={(project) => (
              <AdminProjectRow
                project={project}
                isOwnProject={project.owner.id === currentUser.id}
              />
            )}
          />
        </div>
      )}
    </AdminProjectsPage>
  );
}
