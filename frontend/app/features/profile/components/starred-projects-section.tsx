import { ArrowUpDownIcon, SearchIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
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
import { getStarredProjects } from "~/features/projects/api/project-service";
import DiscoverRow from "~/features/projects/components/discover-row";
import type { StarredProjectSort } from "~/features/projects/model/ProjectDTO";
import type { PublicProjectDTO } from "~/features/projects/model/PublicProjectDTO";
import type { PageDTO } from "~/shared/model/PageDTO";
import { useCancelPendingSearch } from "~/shared/use-cancel-pending-search";

const SORT_LABELS: Record<StarredProjectSort, string> = {
  starred: "Recently starred",
  stars: "Most stars",
  name: "Name (A–Z)",
};

const SORTS: StarredProjectSort[] = ["starred", "stars", "name"];
const SEARCH_DEBOUNCE_MS = 220;

export function parseStarredProjectSort(
  value: string | null,
): StarredProjectSort {
  return value === "stars" || value === "name" ? value : "starred";
}

export function starredProjectsPath(q: string, sort: StarredProjectSort) {
  const params = new URLSearchParams();
  const trimmed = q.trim();
  if (trimmed) {
    params.set("q", trimmed);
  }
  if (sort !== "starred") {
    params.set("sort", sort);
  }
  const search = params.toString();
  return search ? `/account?${search}` : "/account";
}

export default function StarredProjectsSection({
  q,
  sort,
  projects,
}: Readonly<{
  q: string;
  sort: StarredProjectSort;
  projects: PageDTO<PublicProjectDTO>;
}>) {
  const navigate = useNavigate();
  const navigation = useNavigation();
  const loading =
    navigation.state === "loading" &&
    navigation.location?.pathname === "/account";
  const leaving =
    navigation.state === "loading" &&
    navigation.location?.pathname !== "/account";
  const total = projects.page.totalElements;
  const hasFilters = q.length > 0 || sort !== "starred";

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

  // Keep the user at the Starred projects section instead of jumping back to the top of /account.
  function runQuery(nextQ: string, nextSort: StarredProjectSort = sort) {
    cancelPendingSearch();
    void navigate(starredProjectsPath(nextQ, nextSort), {
      replace: true,
      preventScrollReset: true,
    });
  }

  function handleSearchChange(nextValue: string) {
    setSearchValue(nextValue);
    cancelPendingSearch();
    debounceRef.current = setTimeout(
      () => runQuery(nextValue),
      SEARCH_DEBOUNCE_MS,
    );
  }

  function handleSortChange(nextSort: StarredProjectSort | null) {
    if (!nextSort || nextSort === sort) {
      return;
    }
    runQuery(searchValue, nextSort);
  }

  if (total === 0 && !hasFilters) {
    return (
      <p className="type-body text-muted-foreground">
        You have not starred any public projects yet.{" "}
        <Link
          to="/discover"
          className="rounded-sm text-foreground underline underline-offset-4"
        >
          Browse Discover
        </Link>{" "}
        to save designs you want to revisit.
      </p>
    );
  }

  return (
    <>
      <Form
        method="get"
        action="/account"
        onSubmit={(event) => {
          event.preventDefault();
          runQuery(searchValue);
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
            id="account-starred-search"
            name="q"
            type="search"
            aria-label="Search starred projects"
            value={searchValue}
            onChange={(event) => handleSearchChange(event.target.value)}
            placeholder="Search starred projects…"
            className="h-10"
          />
          {searchValue.length > 0 && (
            <InputGroupAddon align="inline-end" className="pr-2">
              <InputGroupButton
                aria-label="Clear search"
                size="icon-xs"
                onClick={() => {
                  setSearchValue("");
                  runQuery("");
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
            aria-label="Sort starred projects"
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
            {SORTS.map((option) => (
              <SelectItem key={option} value={option}>
                {SORT_LABELS[option]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Form>

      {total === 0 ? (
        <section className="flex flex-col items-start gap-3.5 rounded-xl border bg-card p-5 sm:p-8">
          <h3 className="type-page-title">No matching starred projects</h3>
          <p className="max-w-[52ch] type-body text-muted-foreground">
            {q
              ? `No starred projects matched "${q}". Try another search or clear the filter.`
              : "You have not starred any public projects yet."}
          </p>
          <Link
            to="/account"
            preventScrollReset
            className={buttonVariants({ variant: "outline" })}
          >
            Clear filters
          </Link>
        </section>
      ) : (
        <PagedList
          key={`starred|${q}|${sort}`}
          initialPage={projects}
          loadPage={(page) => getStarredProjects({ page, q, sort })}
          noun="projects"
          renderItem={(project) => <DiscoverRow project={project} blocks={[]} />}
          listClassName="divide-y border-y"
        />
      )}
    </>
  );
}
