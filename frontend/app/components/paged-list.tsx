import type { ReactNode } from "react";
import Notice from "~/components/notice";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import type { PageDTO } from "~/shared/model/PageDTO";
import { usePagedItems } from "~/shared/use-paged-items";

type PagedListProps<T extends { id: string | number }> = {
  initialPage: PageDTO<T>;
  loadPage: (page: number) => Promise<PageDTO<T>>;
  noun: string;
  renderItem: (item: T, shown: T[]) => ReactNode;
  listClassName?: string;
  onLoadError?: (error: unknown) => boolean | void;
};

export default function PagedList<T extends { id: string | number }>({
  initialPage,
  loadPage,
  noun,
  renderItem,
  listClassName = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,340px),1fr))] gap-x-6 gap-y-11",
  onLoadError,
}: PagedListProps<T>) {
  const { items, total, hasMore, loading, error, loadMore } = usePagedItems(
    initialPage,
    loadPage,
    onLoadError,
  );
  const shown = `Showing ${items.length} of ${total}`;

  return (
    <>
      <ul className={listClassName}>
        {items.map((item) => (
          <li key={item.id}>{renderItem(item, items)}</li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pt-6">
        {hasMore && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={loadMore}
            disabled={loading}
            className="w-full px-4 sm:w-auto"
          >
            {loading && <Spinner data-icon="inline-start" />}
            {loading ? "Loading…" : error ? "Try again" : "More results"}
          </Button>
        )}
        {error ? (
          <Notice title={`Could not load more ${noun}`} detail={shown} />
        ) : (
          <p
            role="status"
            className="type-small text-muted-foreground tabular-nums"
          >
            {loading ? `Loading more ${noun}…` : shown}
          </p>
        )}
      </div>
    </>
  );
}
