import { describe, expect, it, vi } from "vitest";
import type { CanvasKit } from "canvaskit-wasm";
import { CanvasKitRenderer } from "@/renderer/ck/ckRenderer";

describe("CanvasKitRenderer", () => {
  it("gives its context back to CanvasKit when it is closed, so the old page can leave memory", () => {
    const order: string[] = [];
    class Paint { setAntiAlias() {} setStyle() {} delete() {} }
    const deleteContext = vi.fn(() => { order.push("context"); });
    const ck = {
      GetWebGLContext: () => 7,
      MakeGrContext: () => ({ releaseResourcesAndAbandonContext: () => order.push("release"), delete: () => order.push("skia") }),
      deleteContext, Paint, PaintStyle: { Stroke: 1 },
      TypefaceFontProvider: { Make: () => ({ delete() {} }) },
    } as unknown as CanvasKit;
    const r = new CanvasKitRenderer(ck, document.createElement("canvas"), { bytesOf: () => null } as never, {} as never);
    r.dispose();
    expect(deleteContext).toHaveBeenCalledWith(7);
    expect(order).toEqual(["release", "skia", "context"]); // Skia first: it still needs the context to let go of it
  });
});
