import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FontsDialog } from "@/ui/FontsDialog";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";

beforeEach(() => useScene.getState().setScene(emptyScene("d", "Doc")));
afterEach(cleanup);

const choose = (name: string, head: string) => {
  const bytes = Uint8Array.from(head, (c) => c.charCodeAt(0));
  const file = Object.assign(new File([bytes], name), { arrayBuffer: async () => bytes.buffer });
  fireEvent.change(screen.getByLabelText("Font file"), { target: { files: [file] } });
};

describe("FontsDialog", () => {
  it("says at once that a file is not a font, whatever its name", async () => {
    render(<FontsDialog isOpen onOpenChange={() => {}} />);
    choose("Brand-Bold.ttf", "\x89PNG\r\n");
    expect(await screen.findByRole("alert")).toHaveTextContent("That file is not a font. Use TTF, OTF, WOFF or WOFF2.");
    expect(screen.getByRole("button", { name: "Add font" })).toBeDisabled();
  });

  it("takes a font, reading family and weight from its name", async () => {
    render(<FontsDialog isOpen onOpenChange={() => {}} />);
    choose("Brand-Bold.woff2", "wOF2....");
    expect(await screen.findByLabelText("Family name")).toHaveValue("Brand");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Add font" })).toBeEnabled();
  });
});
