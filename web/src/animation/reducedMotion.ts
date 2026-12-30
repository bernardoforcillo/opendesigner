/** Whether this person asked their system for less movement (read when an animation starts, so a change applies at once). */
export function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}
