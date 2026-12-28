import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { DocCard, type DocSummary } from "@features/home/components/molecules/DocCard";

afterEach(cleanup);

const card = (over: Partial<DocSummary>) =>
  render(
    <DocCard doc={{ id: "d", name: "Doc", updatedAt: 0, screens: 0, flows: 0, ...over }} now={0} onRename={async () => {}} onDelete={() => {}} />,
  );

describe("DocCard", () => {
  it("draws a publication as pages, not as an empty document, and says what it is once", () => {
    const { container } = card({ vertical: "publishing" });
    expect(container.querySelector("[data-thumb='publication']")).not.toBeNull();
    expect(screen.getByText("Publication")).toBeInTheDocument();
    // the raw vertical id is not printed beside its name
    expect(screen.queryByText("publishing")).not.toBeInTheDocument();
    expect(screen.queryByText(/screens/)).not.toBeInTheDocument();
  });

  it("draws a free design as a canvas and does not count screens it cannot have", () => {
    const { container } = card({ vertical: "design" });
    expect(container.querySelector("[data-thumb='design']")).not.toBeNull();
    expect(screen.queryByText(/screens/)).not.toBeInTheDocument();
  });

  it("keeps the screens and flows of a product document", () => {
    const { container } = card({ screens: 3, flows: 1 });
    expect(container.querySelector("[data-thumb]")).toBeNull();
    expect(screen.getByText(/3 screens/)).toBeInTheDocument();
  });
});
