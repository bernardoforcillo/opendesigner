import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { DocUnavailable } from "@features/home/components/atoms/DocUnavailable";

afterEach(cleanup);

describe("DocUnavailable", () => {
  it("a protected document says it is protected and how to get in, not the server's wording", () => {
    render(<DocUnavailable notFound={false} denied message="[unauthenticated] this document is protected: open it from a share link" />);
    const card = screen.getByRole("alert");
    expect(card).toHaveTextContent("This document is protected");
    expect(card).toHaveTextContent("Open it from the share link you were given");
    expect(card).not.toHaveTextContent("unauthenticated");
    expect(screen.getByRole("button", { name: "Back to Home" })).toBeInTheDocument();
  });

  it("a missing document and another failure keep their own words", () => {
    const { rerender } = render(<DocUnavailable notFound />);
    expect(screen.getByRole("alert")).toHaveTextContent("Document not found");
    rerender(<DocUnavailable notFound={false} message="boom" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to open the document");
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
  });

  it("access taken away while the document was open says so, and what to do", () => {
    render(<DocUnavailable notFound={false} denied revoked message="permission_denied" />);
    const card = screen.getByRole("alert");
    expect(card).toHaveTextContent("You no longer have access to this document");
    expect(card).toHaveTextContent("Its owner changed who can open it. Ask them for a new link.");
    expect(card).not.toHaveTextContent("permission_denied");
  });
});
