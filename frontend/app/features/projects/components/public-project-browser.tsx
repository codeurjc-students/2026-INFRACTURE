import {
  ArrowUpDownIcon,
  SearchIcon,
  UserCheckIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Form, Link, useNavigate, useNavigation } from "react-router";
import PagedList from "~/components/paged-list";
import { useCancelPendingSearch } from "~/shared/use-cancel-pending-search";
import { buttonVariants } from "~/components/ui/button";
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
import type { PublicProjectSort } from "~/features/projects/model/ProjectDTO";
import type { PublicProjectDTO } from "~/features/projects/model/PublicProjectDTO";
import type { PageDTO } from "~/shared/model/PageDTO";
import ProjectCard from "./project-card";

const SORT_LABELS: Record<PublicProjectSort, string> = {
  recent: "Recently published",
  trending: "Trending",
  stars: "Most stars",
  name: "Name (A–Z)",
  load: "Highest load",
};

const SEARCH_DEBOUNCE_MS = 220;

export function parsePublicProjectSort(
  value: string | null,
): PublicProjectSort {
  return value === "name" || value === "stars" ? value : "recent";
}

export function publicProjectsPath(
  basePath: string,
  q: string,
  sort: PublicProjectSort,
) {
  const params = new URLSearchParams();
  const trimmed = q.trim();
  if (trimmed) {
    params.set("q", trimmed);
  }
  if (sort !== "recent") {
    params.set("sort", sort);
  }
  const search = params.toString();
  return search ? `${basePath}?${search}` : basePath;
}

// Without a sort or following flag, the one already chosen stays.
type ProjectQuery = {
  q: string;
  sort?: PublicProjectSort;
  following?: boolean;
};

type PublicProjectBrowserProps = {
  basePath: string;
  q: string;
  sort: PublicProjectSort;
  projects: PageDTO<PublicProjectDTO>;
  loadPage: (page: number) => Promise<PageDTO<PublicProjectDTO>>;
  searchId: string;
  searchLabel: string;
  emptyDescription: string;
  emptyHeadingLevel?: "h2" | "h3";
  sorts?: PublicProjectSort[];
  blocks?: string[];
  following?: boolean;
  followingPressed?: boolean;
  canFilterFollowing?: boolean;
  followingCount?: number | null;
  onToggleFollowing?: () => void;
  // What a search or a sort does, when the page keeps more than those two in its address.
  onQuery?: (change: ProjectQuery) => void;
  clearPath?: string;
  renderItem?: (project: PublicProjectDTO) => ReactNode;
  listClassName?: string;
};

export default function PublicProjectBrowser({
  basePath,
  q,
  sort,
  projects,
  loadPage,
  searchId,
  searchLabel,
  emptyDescription,
  emptyHeadingLevel = "h2",
  sorts = ["recent", "name"],
  blocks = [],
  following = false,
  followingPressed = following,
  canFilterFollowing = false,
  followingCount = null,
  onToggleFollowing,
  onQuery,
  clearPath = basePath,
  renderItem = (project) => (
    <ProjectCard project={project} scenario={project.shownScenario} />
  ),
  listClassName,
}: PublicProjectBrowserProps) {
  const navigate = useNavigate();
  const navigation = useNavigation();
  const loading =
    navigation.state === "loading" &&
    navigation.location?.pathname === basePath;
  const leaving =
    navigation.state === "loading" &&
    navigation.location?.pathname !== basePath;
  const total = projects.page.totalElements;
  const hasFilters =
    q.length > 0 || sort !== "recent" || blocks.length > 0 || following;

  const [searchValue, setSearchValue] = useState(q);
  const [prevQ, setPrevQ] = useState(q);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (q !== prevQ) {
    setPrevQ(q);
    setSearchValue(q);
  }

  useCancelPendingSearch(debounceRef, leaving);

  function cancelPendingSearch() {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }

  function runQuery(change: ProjectQuery) {
    cancelPendingSearch();
    if (onQuery) {
      onQuery(change);
      return;
    }
    void navigate(publicProjectsPath(basePath, change.q, change.sort ?? sort), {
      replace: true,
    });
  }

  function handleSearchChange(nextValue: string) {
    setSearchValue(nextValue);
    cancelPendingSearch();
    debounceRef.current = setTimeout(
      () => runQuery({ q: nextValue }),
      SEARCH_DEBOUNCE_MS,
    );
  }

  function handleSortChange(nextSort: PublicProjectSort | null) {
    if (!nextSort || nextSort === sort) {
      return;
    }
    runQuery({ q: searchValue, sort: nextSort });
  }

  function handleFollowingToggle() {
    if (onToggleFollowing) {
      onToggleFollowing();
      return;
    }
    runQuery({ q: searchValue, following: !following });
  }

  const EmptyHeading = emptyHeadingLevel;
  const followingNobody = following && followingCount === 0;
  const followingWithoutTextOrBlocks =
    following && !followingNobody && !q && blocks.length === 0;

  const sortSelect = (
    <Select value={sort} items={SORT_LABELS} onValueChange={handleSortChange}>
      <SelectTrigger
        aria-label="Sort by"
        className={
          canFilterFollowing
            ? "h-10 flex-1 rounded-none border-0 bg-transparent px-3 shadow-none focus-visible:ring-inset dark:bg-transparent sm:w-48 sm:flex-none data-[size=default]:h-10"
            : "h-10 w-full rounded-xl bg-card px-3 sm:w-52 data-[size=default]:h-10"
        }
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
        {sorts.map((option) => (
          <SelectItem key={option} value={option}>
            {SORT_LABELS[option]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <>
      <Form
        method="get"
        action={basePath}
        onSubmit={(event) => {
          event.preventDefault();
          runQuery({ q: searchValue });
        }}
        className={
          canFilterFollowing
            ? "mb-6 flex flex-col overflow-hidden rounded-xl border bg-card has-[[data-slot=input-group-control]:focus-visible]:border-ring has-[[data-slot=input-group-control]:focus-visible]:ring-3 has-[[data-slot=input-group-control]:focus-visible]:ring-ring/50 sm:flex-row sm:items-stretch"
            : "mb-6 flex flex-col gap-2.5 sm:flex-row sm:items-center"
        }
      >
        <InputGroup
          className={
            canFilterFollowing
              ? "h-10 flex-1 rounded-none border-0 bg-transparent shadow-none dark:bg-transparent has-[[data-slot=input-group-control]:focus-visible]:ring-0"
              : "h-10 flex-1 rounded-xl bg-card"
          }
        >
          <InputGroupAddon align="inline-start" className="pl-3">
            {loading ? (
              <Spinner className="size-4" />
            ) : (
              <SearchIcon aria-hidden="true" className="size-4" />
            )}
          </InputGroupAddon>
          <InputGroupInput
            id={searchId}
            name="q"
            type="search"
            aria-label={searchLabel}
            value={searchValue}
            onChange={(event) => handleSearchChange(event.target.value)}
            placeholder="Search published projects…"
            className="h-10"
          />
          {searchValue.length > 0 && (
            <InputGroupAddon align="inline-end" className="pr-2">
              <InputGroupButton
                aria-label="Clear search"
                size="icon-xs"
                onClick={() => {
                  setSearchValue("");
                  runQuery({ q: "" });
                }}
              >
                <XIcon className="size-3.5" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>

        {canFilterFollowing ? (
          <div className="flex items-stretch border-t sm:border-t-0 sm:border-l">
            <button
              type="button"
              aria-pressed={followingPressed}
              onClick={handleFollowingToggle}
              className={`inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 border-r px-3.5 type-body font-medium outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 motion-safe:transition-colors ${
                followingPressed
                  ? "bg-accent text-foreground"
                  : "bg-transparent text-muted-foreground pointer-fine:hover:bg-accent/50 pointer-fine:hover:text-foreground"
              }`}
            >
              {followingPressed ? (
                <UserCheckIcon aria-hidden="true" className="size-4 shrink-0" />
              ) : (
                <UsersIcon aria-hidden="true" className="size-4 shrink-0" />
              )}
              <span>Following</span>
            </button>

            {sortSelect}
          </div>
        ) : (
          sortSelect
        )}
      </Form>

      {total === 0 ? (
        <section className="flex flex-col items-start gap-3.5 rounded-xl border bg-card p-5 sm:p-8">
          <EmptyHeading className="type-page-title">
            {followingNobody
              ? "Not following anyone yet"
              : followingWithoutTextOrBlocks
                ? "No projects from people you follow yet"
                : q || blocks.length > 0
                  ? "No matching public projects"
                  : "No public projects yet"}
          </EmptyHeading>
          <p className="max-w-[52ch] type-body text-muted-foreground">
            {followingNobody
              ? "Found a project you like? Follow its author and their work will show up here."
              : followingWithoutTextOrBlocks
                ? "Published projects from the accounts you follow will appear here."
                : q
                  ? `No published projects matched "${q}". Try another search or clear the filter.`
                  : blocks.length > 0
                    ? "No published project uses all of these blocks. Remove one from the tray."
                    : emptyDescription}
          </p>
          {hasFilters && (
            <Link
              to={clearPath}
              className={buttonVariants({ variant: "outline" })}
            >
              {followingNobody || followingWithoutTextOrBlocks
                ? "Browse all projects"
                : "Clear filters"}
            </Link>
          )}
        </section>
      ) : (
        <PagedList
          key={`${basePath}|${q}|${sort}|${blocks.join()}|${following}`}
          initialPage={projects}
          loadPage={loadPage}
          noun="projects"
          renderItem={renderItem}
          listClassName={listClassName}
        />
      )}
    </>
  );
}
