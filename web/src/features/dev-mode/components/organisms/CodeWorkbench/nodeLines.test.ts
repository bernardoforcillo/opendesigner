import { describe, expect, it } from "vitest";
import { linesOfNode, nodeAtLine } from "@/features/dev-mode/components/organisms/CodeWorkbench/nodeLines";

const JSX = `  return (
    <div
      data-node-id="root"
    >
      <div
        data-node-id="a"
        className="x"
      />
      <div
        data-node-id="b"
      >
        <p data-node-id="c">Hi</p>
        <p data-node-id="d">There</p>
      </div>
      <p
        data-node-id="e"
      />
    </div>
  );`;

const SWIFT = `        ZStack(alignment: .topLeading) {
            // Title (data-node-id="a")
            Text("Hi")
                .font(.system(size: 12))
            // Box (data-node-id="b")
            VStack {
                // In (data-node-id="c")
                Text("In")
            }
            .frame(width: 10)
        }`;

describe("linesOfNode", () => {
  it("takes an element from its opening tag to its closing one", () => {
    expect(linesOfNode(JSX, "a")).toEqual({ from: 4, to: 7 });
    expect(linesOfNode(JSX, "b")).toEqual({ from: 8, to: 13 });
    expect(linesOfNode(JSX, "c")).toEqual({ from: 11, to: 11 });
    expect(linesOfNode(JSX, "root")).toEqual({ from: 1, to: 17 });
  });

  it("takes the comment and what it is over, with its modifiers", () => {
    expect(linesOfNode(SWIFT, "a")).toEqual({ from: 1, to: 3 });
    expect(linesOfNode(SWIFT, "b")).toEqual({ from: 4, to: 9 });
    expect(linesOfNode(SWIFT, "c")).toEqual({ from: 6, to: 7 });
  });

  it("is null for a node the file does not have", () => {
    expect(linesOfNode(JSX, "z")).toBeNull();
  });

  it("nodeAtLine gives the innermost element of a line", () => {
    expect([0, 1, 6, 9, 11, 13, 17, 18].map((l) => nodeAtLine(JSX, l))).toEqual([null, "root", "a", "b", "c", "b", "root", null]);
    expect([0, 3, 7, 9].map((l) => nodeAtLine(SWIFT, l))).toEqual([null, "a", "c", "b"]);
  });
});
