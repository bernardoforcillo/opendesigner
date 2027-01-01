import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { TransitionProperties } from "@features/editor/components/organisms/TransitionProperties";
import { baseScene, flowOf, transition, withFlows } from "@/flow/testSupport";
import { useFlowUi } from "@/store/flowUi";
import { useScene } from "@/store/store";

beforeEach(() => {
  useScene.getState().setScene(withFlows(baseScene(), [flowOf("f1", "A", "Purchase")], [transition("t1", "f1", "A", "B", { label: "Next" })]));
  useScene.setState({ selection: [] });
  useFlowUi.setState({ mode: "flows", selectedTransitionId: null });
});
afterEach(cleanup);

describe("TransitionProperties", () => {
  it("shows the selected arrow's properties, and the screen's otherwise", () => {
    render(<TransitionProperties><p>the screen</p></TransitionProperties>);
    expect(screen.getByText("the screen")).toBeInTheDocument();
    act(() => useFlowUi.getState().selectTransition("t1"));
    expect(screen.getByRole("region", { name: "Transition" })).toHaveTextContent("AB");
    expect(screen.getByLabelText("Label")).toHaveValue("Next");
    expect(screen.queryByText("the screen")).toBeNull();
    // A layer picked after it is what is selected now.
    act(() => useScene.setState({ selection: ["A"] }));
    expect(screen.getByText("the screen")).toBeInTheDocument();
  });

  it("an arrow someone else deleted leaves no empty shell", () => {
    useFlowUi.setState({ selectedTransitionId: "gone" });
    render(<TransitionProperties><p>the screen</p></TransitionProperties>);
    expect(screen.getByText("the screen")).toBeInTheDocument();
  });
});
