import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { NameField } from "@/shared/components/atoms/NameField";
import { useJustMade } from "@/shared/hooks/justMade";

afterEach(cleanup);

function Window() {
  const [all, setAll] = useState(["a"]);
  const [chosen, setChosen] = useState("a");
  const [made, setMade] = useJustMade();
  return (
    <>
      {all.map((id) => <button key={id} onClick={() => setChosen(id)}>{id}</button>)}
      <button onClick={() => { setAll([...all, "b"]); setChosen("b"); setMade("b"); }}>New</button>
      <NameField key={chosen} isNew={chosen === made} label="Name" name={chosen} onRename={() => {}} />
    </>
  );
}

describe("useJustMade", () => {
  it("opens the name of what was just made, and not when it is picked again", () => {
    render(<Window />);
    const name = () => screen.getByRole("textbox", { name: "Name" });
    expect(document.activeElement).not.toBe(name());
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    expect(name()).toHaveValue("b");
    expect(document.activeElement).toBe(name());
    fireEvent.click(screen.getByRole("button", { name: "a" }));
    fireEvent.click(screen.getByRole("button", { name: "b" }));
    expect(name()).toHaveValue("b");
    expect(document.activeElement).not.toBe(name());
  });
});
