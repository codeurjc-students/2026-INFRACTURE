import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ProjectCover from "~/features/projects/components/project-cover";

describe("ProjectCover", () => {
  it("shows the adapted Infracture mark when there is no cover URL", () => {
    const { container } = render(<ProjectCover coverUrl={null} />);

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("renders the thumbnail and falls back to the logo on load error, recovering on a new version", () => {
    const { container, rerender } = render(
      <ProjectCover coverUrl="/api/v1/projects/7/cover?v=first" />,
    );

    const firstImg = container.querySelector("img");
    expect(firstImg).toHaveAttribute("src", "/api/v1/projects/7/cover?v=first");

    fireEvent.error(firstImg!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();

    rerender(<ProjectCover coverUrl="/api/v1/projects/7/cover?v=second" />);
    const secondImg = container.querySelector("img");
    expect(secondImg).toHaveAttribute(
      "src",
      "/api/v1/projects/7/cover?v=second",
    );
  });
});
