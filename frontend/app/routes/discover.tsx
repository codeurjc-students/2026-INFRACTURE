import type { Route } from "./+types/discover";
import { ArrowUpDownIcon, SearchIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Form,
  Link,
  useNavigate,
  useNavigation,
  useRevalidator,
} from "react-router";
import AppHeader from "~/components/app-header";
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
import { getPublicProjects } from "~/features/projects/api/project-service";
import PublicProjectCard from "~/features/projects/components/public-project-card";
import type { PublicProjectSort } from "~/features/projects/model/ProjectDTO";

const SORT_LABELS: Record<PublicProjectSort, string> = {
  recent: "Recently published",
  name: "Name (A–Z)",
};

const SEARCH_DEBOUNCE_MS = 220;

export function meta() {
  return [
    { title: "Discover | Infracture" },
    {
      name: "description",
      content: "Browse published architecture projects in Infracture.",
    },
  ];
}

function parseSort(value: string | null): PublicProjectSort {
  return value === "name" ? "name" : "recent";
}

function discoverPath(q: string, sort: PublicProjectSort) {
  const params = new URLSearchParams();
  const trimmed = q.trim();
  if (trimmed) {
    params.set("q", trimmed);
  }
  if (sort !== "recent") {
    params.set("sort", sort);
  }
  const search = params.toString();
  return search ? `/discover?${search}` : "/discover";
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const sort = parseSort(url.searchParams.get("sort"));
  const projects = await getPublicProjects({ page: 0, q, sort });
  return { projects, q, sort };
}

function DiscoverPage({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-svh">
      <AppHeader />
      <div className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <main>
          <section className="flex flex-col gap-4 pt-8 pb-7 sm:pt-14 sm:pb-10">
            <h1 className="type-headline">Discover</h1>
            <p className="max-w-[54ch] type-title text-muted-foreground">
              Explore projects published by active accounts. Public projects are
              read-only and never expose private account data or execution
              history.
            </p>
          </section>
          {children}
        </main>
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  const revalidator = useRevalidator();

  return (
    <DiscoverPage>
      <section className="flex flex-col items-start gap-4 rounded-xl border bg-card p-5 sm:p-8">
        <h2 className="type-page-title">Public projects unavailable</h2>
        <p
          role="alert"
          className="max-w-[52ch] type-body text-muted-foreground"
        >
          Published projects could not be loaded. Try again in a moment.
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
    </DiscoverPage>
  );
}

export default function DiscoverRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const { projects, q, sort } = loaderData;
  const navigate = useNavigate();
  const navigation = useNavigation();
  const loading =
    navigation.state === "loading" &&
    navigation.location?.pathname === "/discover";
  const total = projects.page.totalElements;
  const hasFilters = q.length > 0 || sort !== "recent";

  const [searchValue, setSearchValue] = useState(q);
  const [prevQ, setPrevQ] = useState(q);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (q !== prevQ) {
    setPrevQ(q);
    setSearchValue(q);
  }

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) {
        clearTimeout(debounceRef.current);
      }
    };
  }, []);

  function updateQuery(nextQ: string, nextSort: PublicProjectSort) {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    void navigate(discoverPath(nextQ, nextSort), { replace: true });
  }

  function handleSearchChange(nextValue: string) {
    setSearchValue(nextValue);
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      void navigate(discoverPath(nextValue, sort), { replace: true });
    }, SEARCH_DEBOUNCE_MS);
  }

  function handleSortChange(nextSort: PublicProjectSort | null) {
    if (!nextSort || nextSort === sort) {
      return;
    }
    updateQuery(searchValue, nextSort);
  }

  return (
    <DiscoverPage>
      <Form
        method="get"
        action="/discover"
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
            id="discover-search"
            name="q"
            type="search"
            aria-label="Search projects"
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
          <h2 className="type-page-title">
            {q ? "No matching public projects" : "No public projects yet"}
          </h2>
          <p className="max-w-[52ch] type-body text-muted-foreground">
            {q
              ? `No published projects matched "${q}". Try another search or clear the filter.`
              : "Published projects from active accounts will appear here."}
          </p>
          {hasFilters && (
            <Link
              to="/discover"
              className={buttonVariants({ variant: "outline" })}
            >
              Clear filters
            </Link>
          )}
        </section>
      ) : (
        <PagedList
          key={`${q}|${sort}`}
          initialPage={projects}
          loadPage={(page) => getPublicProjects({ page, q, sort })}
          noun="projects"
          renderItem={(project) => <PublicProjectCard project={project} />}
        />
      )}
    </DiscoverPage>
  );
}
