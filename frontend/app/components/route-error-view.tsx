import { useRevalidator } from "react-router";
import Notice, { NoticeAction } from "./notice";

// A list that did not load inside a page that still stands. When nothing is left, use ErrorPage.
export default function RouteErrorView({ title }: { title: string }) {
  const revalidator = useRevalidator();
  const retrying = revalidator.state === "loading";

  return (
    <Notice
      title={title}
      actions={
        <NoticeAction
          onClick={() => revalidator.revalidate()}
          disabled={retrying}
        >
          {retrying ? "Loading…" : "Try again"}
        </NoticeAction>
      }
    />
  );
}
