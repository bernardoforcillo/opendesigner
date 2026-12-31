/** The longest name the server takes for a document, in characters. */
export const MAX_DOC_NAME = 120;

/**
 * A name made from a document's own, such as "X (copy)", within the limit: it is X that gives way, not the ending.
 * A document whose name was near the limit could not be copied at all.
 */
export function docNameFrom(name: string, make: (name: string) => string): string {
  const over = [...make(name)].length - MAX_DOC_NAME;
  if (over <= 0) return make(name);
  // An ending as long as the limit itself (a version may have such a name) is cut too.
  return [...make(`${[...name].slice(0, -over - 1).join("").trimEnd()}…`)].slice(0, MAX_DOC_NAME).join("");
}
