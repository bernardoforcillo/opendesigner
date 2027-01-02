import { afterEach, describe, expect, it, vi } from "vitest";
import { pictureTone, type ReadPixels } from "@/canvas/pictureTone";
import { imageCache } from "@/renderer/imageCache";

afterEach(() => { vi.restoreAllMocks(); });
const arrived = (w: number, h: number) => vi.spyOn(imageCache, "get").mockReturnValue({ status: "ready", image: { naturalWidth: w, naturalHeight: h } as HTMLImageElement });
const photo = { kind: "image" as const, width: 200, height: 100, image: { assetHash: "h" } };

describe("pictureTone", () => {
  it("is the mean of the pixels to the right of the point, see-through ones apart", () => {
    arrived(1000, 500);
    const read = vi.fn<ReadPixels>(() => [255, 0, 0, 255, 0, 0, 255, 255, 9, 9, 9, 0]);
    expect(pictureTone("d", photo, undefined, 100, 50, read)).toEqual({ r: 0.5, g: 0, b: 0.5 });
    expect(read.mock.calls[0]!.slice(1)).toEqual([500, 250, 300, 50]);
    pictureTone("d", photo, undefined, 199, 99, read); // near the corner, still inside the picture
    expect(read.mock.calls[1]!.slice(1)).toEqual([700, 450, 300, 50]);
  });

  it("as a fill covers the shape: what is cut off on the sides is not what is behind", () => {
    arrived(1000, 500);
    const read = vi.fn<ReadPixels>(() => [0, 0, 0, 255]);
    pictureTone("d", { kind: "rect", width: 100, height: 100 }, { r: 0, g: 0, b: 0, a: 1, image: { assetHash: "h", mode: "fill" } }, 0, 0, read);
    expect(read.mock.calls[0]!.slice(1)).toEqual([250, 0, 300, 50]);
  });

  it("says nothing of a picture that has not arrived, or cannot be read", () => {
    vi.spyOn(imageCache, "get").mockReturnValue({ status: "loading", image: null });
    expect(pictureTone("d", photo, undefined, 0, 0)).toBeNull();
    arrived(10, 10);
    expect(pictureTone("d", photo, undefined, 0, 0, () => { throw new Error("tainted"); })).toBeNull();
  });
});
