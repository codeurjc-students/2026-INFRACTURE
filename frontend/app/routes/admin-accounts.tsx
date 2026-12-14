import type { Route } from "./+types/admin-accounts";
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
import {
  getAdminUserDeletions,
  getAdminUsers,
  type AdminUserRoleFilter,
  type AdminUserSort,
  type AdminUserStatusFilter,
} from "~/features/admin/api/admin-user-service";
import AdminAccountRow from "~/features/admin/components/admin-account-row";
import AdminPage from "~/features/admin/components/admin-page";
import PendingAccountDeletions, {
  type RequestedAccountDeletion,
} from "~/features/admin/components/pending-account-deletions";
import { requireUser } from "~/features/auth/session";
import { HttpError } from "~/shared/api/api-fetch";

const SORT_LABELS: Record<AdminUserSort, string> = {
  recent: "Newest accounts",
  name: "Display name (A–Z)",
  username: "Username (A–Z)",
};

const ROLE_LABELS: Record<AdminUserRoleFilter, string> = {
  ALL: "All roles",
  USER: "Users",
  ADMIN: "Administrator",
};

const STATUS_LABELS: Record<AdminUserStatusFilter, string> = {
  ALL: "All statuses",
  ACTIVE: "Active",
  INACTIVE: "Inactive",
};

const SEARCH_DEBOUNCE_MS = 220;

export function parseAdminUserSort(value: string | null): AdminUserSort {
  if (value === "name" || value === "username") {
    return value;
  }
  return "recent";
}

export function parseAdminUserRole(value: string | null): AdminUserRoleFilter {
  if (value === "USER" || value === "ADMIN") {
    return value;
  }
  return "ALL";
}

export function parseAdminUserStatus(
  value: string | null,
): AdminUserStatusFilter {
  if (value === "ACTIVE" || value === "INACTIVE") {
    return value;
  }
  return "ALL";
}

export function adminAccountsPath(
  q: string,
  role: AdminUserRoleFilter,
  status: AdminUserStatusFilter,
  sort: AdminUserSort,
) {
  const params = new URLSearchParams();
  const trimmed = q.trim();
  if (trimmed) {
    params.set("q", trimmed);
  }
  if (role !== "ALL") {
    params.set("role", role);
  }
  if (status !== "ALL") {
    params.set("status", status);
  }
  if (sort !== "recent") {
    params.set("sort", sort);
  }
  const search = params.toString();
  return search ? `/admin/accounts?${search}` : "/admin/accounts";
}

export function meta() {
  return [{ title: "Account administration | Infracture" }];
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const currentUser = await requireUser(request);
  if (currentUser.role !== "ADMIN") {
    return { forbidden: true as const };
  }
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const role = parseAdminUserRole(url.searchParams.get("role"));
  const status = parseAdminUserStatus(url.searchParams.get("status"));
  const sort = parseAdminUserSort(url.searchParams.get("sort"));
  try {
    const [accounts, pendingDeletions] = await Promise.all([
      getAdminUsers({ page: 0, q, role, status, sort }),
      getAdminUserDeletions(),
    ]);
    return {
      forbidden: false as const,
      currentUser,
      accounts,
      pendingDeletions,
      q,
      role,
      status,
      sort,
    };
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) {
      return { forbidden: true as const };
    }
    throw error;
  }
}

function AdminAccountsPage({
  children,
  showNav = true,
}: {
  children: React.ReactNode;
  showNav?: boolean;
}) {
  return (
    <AdminPage
      title="Account administration"
      description="Review registered accounts. Edit display names, remove profile photos, deactivate and reactivate accounts, or permanently delete ordinary accounts. Email, username, password and role remain protected."
      showNav={showNav}
    >
      {children}
    </AdminPage>
  );
}

export function ErrorBoundary() {
  const revalidator = useRevalidator();

  return (
    <AdminAccountsPage>
      <section className="flex flex-col items-start gap-4 rounded-xl border bg-card p-5 sm:p-8">
        <h2 className="type-page-title">Accounts unavailable</h2>
        <p
          role="alert"
          className="max-w-[52ch] type-body text-muted-foreground"
        >
          Account administration could not be loaded. Try again in a moment.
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
    </AdminAccountsPage>
  );
}

export default function AdminAccountsRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  const navigate = useNavigate();
  const navigation = useNavigation();
  const loading =
    navigation.state === "loading" &&
    navigation.location?.pathname === "/admin/accounts";
  const leaving =
    navigation.state === "loading" &&
    navigation.location?.pathname !== "/admin/accounts";

  const initialQ = loaderData.forbidden ? "" : loaderData.q;
  const [searchValue, setSearchValue] = useState(initialQ);
  const [prevQ, setPrevQ] = useState(initialQ);
  const [requestedDeletion, setRequestedDeletion] =
    useState<RequestedAccountDeletion | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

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
      <AdminAccountsPage showNav={false}>
        <section className="flex flex-col items-start gap-4 rounded-xl border bg-card p-5 sm:p-8">
          <h2 className="type-page-title">Administrator access required</h2>
          <p
            role="alert"
            className="max-w-[52ch] type-body text-muted-foreground"
          >
            You do not have permission to access account administration.
          </p>
          <Link
            to="/projects"
            className={buttonVariants({ variant: "outline" })}
          >
            Back to projects
          </Link>
        </section>
      </AdminAccountsPage>
    );
  }

  const { currentUser, accounts, pendingDeletions, q, role, status, sort } =
    loaderData;
  const total = accounts.page.totalElements;
  const firstPageIds = accounts.content.map((item) => item.id).join(",");
  const hasFilters =
    q.length > 0 || role !== "ALL" || status !== "ALL" || sort !== "recent";

  function updateQuery(
    nextQ: string,
    nextRole: AdminUserRoleFilter,
    nextStatus: AdminUserStatusFilter,
    nextSort: AdminUserSort,
  ) {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    void navigate(adminAccountsPath(nextQ, nextRole, nextStatus, nextSort), {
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
      void navigate(adminAccountsPath(nextValue, role, status, sort), {
        replace: true,
      });
    }, SEARCH_DEBOUNCE_MS);
  }

  return (
    <AdminAccountsPage>
      <PendingAccountDeletions
        deletions={pendingDeletions}
        requestedDeletion={requestedDeletion}
      />
      <Form
        method="get"
        action="/admin/accounts"
        onSubmit={(event) => {
          event.preventDefault();
          updateQuery(searchValue, role, status, sort);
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
            ref={searchInputRef}
            id="admin-accounts-search"
            name="q"
            type="search"
            aria-label="Search accounts"
            value={searchValue}
            onChange={(event) => handleSearchChange(event.target.value)}
            placeholder="Search by display name, username or email…"
            className="h-10"
          />
          {searchValue.length > 0 && (
            <InputGroupAddon align="inline-end" className="pr-2">
              <InputGroupButton
                aria-label="Clear search"
                size="icon-xs"
                onClick={() => {
                  setSearchValue("");
                  updateQuery("", role, status, sort);
                }}
              >
                <XIcon className="size-3.5" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:flex">
          <Select
            value={role}
            items={ROLE_LABELS}
            onValueChange={(nextRole) => {
              if (nextRole && nextRole !== role) {
                updateQuery(searchValue, nextRole, status, sort);
              }
            }}
          >
            <SelectTrigger
              aria-label="Filter by role"
              className="h-10 w-full rounded-xl bg-card px-3 lg:w-40 data-[size=default]:h-10"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" alignItemWithTrigger={false}>
              <SelectItem value="ALL">{ROLE_LABELS.ALL}</SelectItem>
              <SelectItem value="USER">{ROLE_LABELS.USER}</SelectItem>
              <SelectItem value="ADMIN">{ROLE_LABELS.ADMIN}</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={status}
            items={STATUS_LABELS}
            onValueChange={(nextStatus) => {
              if (nextStatus && nextStatus !== status) {
                updateQuery(searchValue, role, nextStatus, sort);
              }
            }}
          >
            <SelectTrigger
              aria-label="Filter by status"
              className="h-10 w-full rounded-xl bg-card px-3 lg:w-40 data-[size=default]:h-10"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" alignItemWithTrigger={false}>
              <SelectItem value="ALL">{STATUS_LABELS.ALL}</SelectItem>
              <SelectItem value="ACTIVE">{STATUS_LABELS.ACTIVE}</SelectItem>
              <SelectItem value="INACTIVE">{STATUS_LABELS.INACTIVE}</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={sort}
            items={SORT_LABELS}
            onValueChange={(nextSort) => {
              if (nextSort && nextSort !== sort) {
                updateQuery(searchValue, role, status, nextSort);
              }
            }}
          >
            <SelectTrigger
              aria-label="Sort accounts"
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
              <SelectItem value="username">{SORT_LABELS.username}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </Form>

      {total === 0 ? (
        <section className="flex flex-col items-start gap-3.5 rounded-xl border bg-card p-5 sm:p-8">
          <h2 className="type-page-title">No matching accounts</h2>
          <p className="max-w-[52ch] type-body text-muted-foreground">
            No accounts matched the current filters. Try another search or clear
            the filters.
          </p>
          {hasFilters && (
            <Link
              to="/admin/accounts"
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
            className="hidden items-center gap-4 rounded-t-xl border border-b-0 bg-muted/40 px-5 py-2.5 type-caption font-medium text-muted-foreground md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_10rem_13.5rem]"
          >
            <span>Account</span>
            <span>Email</span>
            <span>Role &amp; status</span>
            <span className="justify-self-end">Actions</span>
          </div>
          <PagedList
            key={`${q}|${role}|${status}|${sort}|${total}|${firstPageIds}`}
            initialPage={accounts}
            loadPage={(page) =>
              getAdminUsers({ page, q, role, status, sort })
            }
            noun="accounts"
            listClassName="divide-y overflow-hidden rounded-xl border bg-card md:rounded-t-none"
            renderItem={(account) => (
              <AdminAccountRow
                initialUser={account}
                isCurrentUser={account.id === currentUser.id}
                onDeleted={(deleted) => {
                  setRequestedDeletion({
                    id: deleted.id,
                    username: deleted.username,
                    displayName: deleted.displayName,
                  });
                  searchInputRef.current?.focus();
                }}
              />
            )}
          />
        </div>
      )}
    </AdminAccountsPage>
  );
}
