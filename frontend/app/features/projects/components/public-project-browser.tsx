import { ArrowUpDownIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Form, Link, useNavigate, useNavigation } from "react-router";
import PagedList from "~/components/paged-list";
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
import type {
  ProjectDTO,
  PublicProjectSort,
} from "~/features/projects/model/ProjectDTO";
import type { PageDTO } from "~/shared/model/PageDTO";
import PublicProjectCard from "./public-project-card";

const SORT_LABELS: Record<PublicProjectSort, string> = {
  recent: "Recently published",
  name: "Name (A–Z)",
};

const SEARCH_DEBOUNCE_MS = 220;

export function parsePublicProjectSort(value: string | null): PublicProjectSort {
  return value === "name" ? "name" : "recent";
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

type PublicProjectBrowserProps = {
  basePath: string;
  q: string;
  sort: PublicProjectSort;
  projects: PageDTO<ProjectDTO>;
  loadPage: (page: number) => Promise<PageDTO<ProjectDTO>>;
  searchId: string;
  searchLabel: string;
  emptyDescription: string;
  emptyHeadingLevel?: "h2" | "h3";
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
  const hasFilters = q.length > 0 || sort !== "recent";

  const [searchValue, setSearchValue] = useState(q);
  const [prevQ, setPrevQ] = useState(q);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (q !== prevQ) {
    setPrevQ(q);
    setSearchValue(q);
  }

  // A pending search would cancel the navigation to another page, so it is dropped when one starts.
  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) {
        clearTimeout(debounceRef.current);
      }
    };
  }, [leaving]);

  function updateQuery(nextQ: string, nextSort: PublicProjectSort) {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    void navigate(publicProjectsPath(basePath, nextQ, nextSort), {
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
      void navigate(publicProjectsPath(basePath, nextValue, sort), {
        replace: true,
      });
    }, SEARCH_DEBOUNCE_MS);
  }

  function handleSortChange(nextSort: PublicProjectSort | null) {
    if (!nextSort || nextSort === sort) {
      return;
    }
    updateQuery(searchValue, nextSort);
  }

  const EmptyHeading = emptyHeadingLevel;

  return (
    <>
      <Form
        method="get"
        action={basePath}
        onSubmit={(event) => {
          event.preventDefault();
          updateQuery(searchValue, sort);
        }}
        className="mb-6 flex flex-col gap-2.5 sm:flex-row sm:items-center"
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
                  updateQuery("", sort);
                }}
              >
                <XIcon className="size-3.5" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>

        <Select
          value={sort}
          items={SORT_LABELS}
          onValueChange={handleSortChange}
        >
          <SelectTrigger
            aria-label="Sort by"
            className="h-10 w-full rounded-xl bg-card px-3 sm:w-52 data-[size=default]:h-10"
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
      </Form>

      {total === 0 ? (
        <section className="flex flex-col items-start gap-3.5 rounded-xl border bg-card p-5 sm:p-8">
          <EmptyHeading className="type-page-title">
            {q ? "No matching public projects" : "No public projects yet"}
          </EmptyHeading>
          <p className="max-w-[52ch] type-body text-muted-foreground">
            {q
              ? `No published projects matched "${q}". Try another search or clear the filter.`
              : emptyDescription}
          </p>
          {hasFilters && (
            <Link
              to={basePath}
              className={buttonVariants({ variant: "outline" })}
            >
              Clear filters
            </Link>
          )}
        </section>
      ) : (
        <PagedList
          key={`${basePath}|${q}|${sort}`}
          initialPage={projects}
          loadPage={loadPage}
          noun="projects"
          renderItem={(project) => <PublicProjectCard project={project} />}
        />
      )}
    </>
  );
}
