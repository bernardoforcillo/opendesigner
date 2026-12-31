// A FINGER OR A POINTER. A fingertip covers what it touches and lands some 10 px from where it aims, so the handles
// give it more room than a mouse, and are drawn accordingly. One flag for the hit-test and for the drawing: a sign
// that does something else when touched would be worse than none. Before the first press, the device says which it is.
let finger = typeof matchMedia === "function" && matchMedia("(pointer: coarse)")?.matches === true;

export function usingFinger(): boolean {
  return finger;
}

/** Told by the canvas for every press and move (a pen is precise, and counts as a pointer). */
export function notePointer(type: string | undefined): void {
  finger = type === "touch";
}
