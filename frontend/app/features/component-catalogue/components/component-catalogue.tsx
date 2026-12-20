import { CircleAlertIcon } from "lucide-react";
import { useState } from "react";
import Machine from "~/components/machine";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import type { PageDTO } from "~/shared/model/PageDTO";
import { getComponentTemplates } from "../api/component-template-service";
import { summariseComponent } from "../component-summary";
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
      <div className="flex flex-col gap-4 pb-10 sm:pb-14">
        <h1 id="component-catalogue-heading" className="type-headline">
          Component catalogue
        </h1>
        <p className="max-w-[46ch] type-title text-muted-foreground">
          The machines you can wire together. Each one becomes a real container
          when you run the scenario.
        </p>
      </div>

      {componentTemplates.length === 0 ? (
        <section className="flex flex-col items-start gap-2 rounded-xl border bg-card p-5 sm:p-8">
          <p className="type-body text-muted-foreground">
            No component templates are currently available.
          </p>
        </section>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {componentTemplates.map((template) => (
            <li
              key={template.key}
              className="flex flex-col overflow-clip rounded-xl bg-card p-5 sm:p-6"
            >
              <div className="machine-stage -mx-5 -mt-5 grid h-60 place-items-center sm:-mx-6 sm:-mt-6">
                <Machine
                  type={template.type}
                  className="relative h-44 w-auto"
                />
              </div>
              <h2 className="pt-6 font-display text-2xl leading-[1.15] font-[640] tracking-[-0.025em]">
                {template.name}
              </h2>
              <p className="pt-2 pb-5 text-[15px] leading-[1.45] text-muted-foreground">
                {summariseComponent(template.type)}
              </p>
              <dl className="mt-auto grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 type-small">
                <dt className="text-muted-foreground">Type</dt>
                <dd className="font-mono">{template.type}</dd>
                <dt className="text-muted-foreground">Key</dt>
                <dd className="font-mono [overflow-wrap:anywhere]">
                  {template.key}
                </dd>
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
