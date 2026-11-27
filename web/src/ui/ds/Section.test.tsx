import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Section } from "@/ui/ds";

const KEY = "od.sections";
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, boolean>;

describe("Section defaults", () => {
  beforeEach(() => localStorage.removeItem(KEY));
  afterEach(() => { cleanup(); localStorage.removeItem(KEY); });

  it("is open unless it says otherwise", () => {
    render(<Section title="Fill">content</Section>);
    expect(screen.getByText("content")).toBeInTheDocument();
  });

  it("starts closed with defaultOpen={false} and opens on a click", () => {
    render(<Section title="Export" defaultOpen={false}>content</Section>);
    expect(screen.queryByText("content")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getByText("content")).toBeInTheDocument();
    expect(stored().Export).toBe(false);
  });

  it("remembers a person's choice and it beats the default, in both directions", () => {
    localStorage.setItem(KEY, JSON.stringify({ Export: false, Fill: true }));
    render(<><Section title="Export" defaultOpen={false}>export body</Section><Section title="Fill">fill body</Section></>);
    expect(screen.getByText("export body")).toBeInTheDocument(); // opened by choice, though it defaults closed
    expect(screen.queryByText("fill body")).not.toBeInTheDocument(); // closed by choice, though it defaults open
  });

  it("reads what older versions stored: true meant closed", () => {
    localStorage.setItem(KEY, JSON.stringify({ Fill: true }));
    render(<Section title="Fill">fill body</Section>);
    expect(screen.queryByText("fill body")).not.toBeInTheDocument();
  });

  it("stores closing as an explicit choice, so a later default change cannot undo it", () => {
    render(<Section title="Fill">fill body</Section>);
    fireEvent.click(screen.getByRole("button", { name: "Fill" }));
    expect(stored().Fill).toBe(true);
  });
});
