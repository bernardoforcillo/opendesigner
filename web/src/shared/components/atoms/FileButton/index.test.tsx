import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FileButton } from "@/shared/components/atoms/FileButton";

afterEach(cleanup);

describe("FileButton", () => {
  it("opens the file field from a button, and hands the file over", () => {
    const onFile = vi.fn();
    render(<FileButton label="Table file" accept=".csv" onFile={onFile}>Choose a file…</FileButton>);
    const field = screen.getByLabelText("Table file") as HTMLInputElement;
    const opened = vi.spyOn(field, "click");
    fireEvent.click(screen.getByRole("button", { name: "Choose a file…" }));
    expect(opened).toHaveBeenCalledOnce();
    const file = new File(["a"], "a.csv");
    fireEvent.change(field, { target: { files: [file] } });
    expect(onFile).toHaveBeenCalledExactlyOnceWith(file);
    fireEvent.change(field, { target: { files: [] } }); // the chooser was closed without a file
    expect(onFile).toHaveBeenCalledOnce();
  });
});
