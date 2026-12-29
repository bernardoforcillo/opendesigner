import { describe, it, expect, afterEach } from "vitest";
import { I18nProvider } from "react-aria-components";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { useLanguage } from "@/i18n";
import { Button, IconButton, Section } from "@/ui/ds";
import { NumberField } from "@/ui/fields/NumberField";
import { SegButtons, SegRadio } from "@/ui/ds/props-controls";
import { ColorField } from "@/shared/components/molecules/ColorField";

afterEach(() => { cleanup(); useLanguage.getState().set("en"); });

// The shared controls translate their own labels, so every panel built from them follows the language.
describe("shared controls follow the interface language", () => {
  it("translates a field label, an icon button, a button and the segments", () => {
    useLanguage.getState().set("es");
    render(
      <>
        <NumberField label="Thickness" value={1} onCommit={() => {}} />
        <IconButton icon="plus" label="Add shadow" />
        <Button>Detach</Button>
        <SegRadio label="Alignment" value="left" onChange={() => {}} options={[{ value: "left", label: "Left" }]} />
      </>,
    );
    expect(screen.getByRole("textbox", { name: "Grosor" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Añadir sombra" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Desvincular" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Alineación" })).toBeTruthy();
  });

  it("a number is written with a point in every language, and a typed point is taken", () => {
    const got: number[] = [];
    render(
      <I18nProvider locale="de">
        <NumberField label="Thickness" value={1.3} onCommit={(v) => got.push(v)} />
      </I18nProvider>,
    );
    const field = screen.getByRole("textbox") as HTMLInputElement;
    expect(field.value).toBe("1.3");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "12.5" } });
    fireEvent.blur(field);
    expect(got).toEqual([12.5]);
  });

  it("a label with a context shows its own translation, and the plain word in English", () => {
    const controls = (
      <>
        <NumberField label="Light|glass effect" value={1} onCommit={() => {}} />
        <ColorField label="Weight|stroke" value={null} onCommit={() => {}} />
        <IconButton icon="plus" label="Unlisted" />
        <Button>Draw|animation</Button>
        <SegButtons label="Stroke cap" value="square" onPick={() => {}} options={[{ value: "square", label: "Square|stroke cap" }]} />
        <Section title="Screen|blend mode">x</Section>
      </>
    );
    const { unmount } = render(controls);
    expect(screen.getByRole("textbox", { name: "Light" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Weight" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unlisted" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Draw" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Square" })).toBeTruthy();
    expect(screen.getByText("Screen")).toBeTruthy();
    expect(document.body.textContent).not.toContain("|");
    unmount();

    useLanguage.getState().set("it");
    render(controls);
    expect(screen.getByRole("textbox", { name: "Luce" })).toBeTruthy(); // not "Chiaro", the light theme
    expect(screen.getByRole("textbox", { name: "Spessore" })).toBeTruthy(); // not "Peso", the font weight
    expect(screen.getByRole("button", { name: "Unlisted" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Disegno" })).toBeTruthy(); // not "Disegna", the step
    expect(screen.getByRole("button", { name: "Quadrata" })).toBeTruthy(); // not "Quadrato", the shape
    expect(screen.getByText("Scolora")).toBeTruthy(); // not "Schermata", an app screen
    expect(document.body.innerHTML).not.toContain("|");
  });

  it("leaves a label with no entry as written", () => {
    useLanguage.getState().set("fr");
    render(<IconButton icon="plus" label="Something unlisted" />);
    expect(screen.getByRole("button", { name: "Something unlisted" })).toBeTruthy();
  });

  it("a colour field shows a name from the document as written when told it is one", () => {
    useLanguage.getState().set("es");
    render(
      <>
        <ColorField label="Fill" value={null} onCommit={() => {}} />
        <ColorField label="Stroke" literal value={null} onCommit={() => {}} />
      </>,
    );
    expect(screen.getByRole("textbox", { name: "Relleno" })).toBeTruthy(); // a catalog key
    expect(screen.getByRole("textbox", { name: "Stroke" })).toBeTruthy(); // a layer called "Stroke"
  });
});
