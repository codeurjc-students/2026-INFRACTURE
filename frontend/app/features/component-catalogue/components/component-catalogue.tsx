import { CircleAlertIcon } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import type { PageDTO } from "~/shared/model/PageDTO";
import { getComponentTemplates } from "../api/component-template-service";
import type { ComponentTemplateDTO } from "../model/ComponentTemplateDTO";

interface ComponentCatalogueProps {
  initialPage: PageDTO<ComponentTemplateDTO>;
}

export default function ComponentCatalogue({
  initialPage,
}: ComponentCatalogueProps) {
  const [catalogue, setCatalogue] = useState(initialPage);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const componentTemplates = catalogue.content;
  const hasMore = catalogue.page.number + 1 < catalogue.page.totalPages;

  async function loadMore() {
    setLoading(true);
    setError(false);

    try {
      const nextPage = await getComponentTemplates(catalogue.page.number + 1);
      setCatalogue((current) => {
        const existingKeys = new Set(
          current.content.map((template) => template.key),
        );
        return {
          ...nextPage,
          content: [
            ...current.content,
            ...nextPage.content.filter(
              (template) => !existingKeys.has(template.key),
            ),
          ],
        };
      });
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-labelledby="component-catalogue-heading">
      <div className="mb-8 flex flex-col gap-3 border-b pb-6 sm:mb-10 sm:pb-8">
        <p className="font-mono type-caption uppercase tracking-wider text-muted-foreground">
          Infrastructure building blocks
        </p>
        <h1 id="component-catalogue-heading" className="type-headline">
          Component catalogue
        </h1>
        <p className="max-w-[54ch] type-title text-muted-foreground">
          Choose from the component templates currently available in the
          platform catalogue.
        </p>
      </div>

      {componentTemplates.length === 0 ? (
        <section className="flex flex-col items-start gap-2 rounded-xl border bg-card p-5 sm:p-8">
          <p className="type-body text-muted-foreground">
            No component templates are currently available.
          </p>
        </section>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {componentTemplates.map((template) => (
            <li
              key={template.key}
              className="rounded-xl border bg-card p-5"
            >
              <h2 className="type-title text-foreground">{template.name}</h2>
              <dl className="mt-4 space-y-3 type-small">
                <div>
                  <dt className="text-muted-foreground">Type</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {template.type}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Key</dt>
                  <dd className="mt-0.5 font-mono text-foreground">
                    {template.key}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <Alert variant="destructive" className="enter-soft mt-6 max-w-xl">
          <CircleAlertIcon />
          <AlertTitle>Could not load more component templates.</AlertTitle>
          <AlertDescription>
            The templates already shown are still here. Please try again.
          </AlertDescription>
        </Alert>
      )}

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
            {loading && <Spinner data-icon="inline-start" aria-hidden="true" />}
            {loading ? "Loading…" : error ? "Try again" : "More results"}
          </Button>
        )}
        <p
          role="status"
          className="type-small text-muted-foreground tabular-nums"
        >
          {loading
            ? "Loading more component templates…"
            : `${componentTemplates.length} of ${catalogue.page.totalElements} component templates`}
        </p>
      </div>
    </section>
  );
}
