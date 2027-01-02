import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { TemplatePreview } from "@features/home/components/molecules/TemplatePreview";
import { templateById } from "@/templates/catalog";

afterEach(cleanup);

describe("TemplatePreview", () => {
  it("cuts at the edge of its screen what sticks out, and draws a bar for each line of a title", () => {
    render(<TemplatePreview template={templateById("social-posts")!} />);
    const svg = screen.getByRole("img", { name: "Preview: Social posts" });
    const circles = [...svg.querySelectorAll("ellipse")];
    expect(circles).toHaveLength(3);
    for (const c of circles) {
      const id = /url\(#(.*)\)/.exec(c.closest("g")!.getAttribute("clip-path")!)![1]!;
      expect(svg.querySelector(`clipPath[id="${id}"]`)).not.toBeNull();
    }
    // In each post: the label, two lines of title, two of details.
    expect(svg.querySelectorAll('rect[opacity="0.5"]')).toHaveLength(15);
  });
});
