/** Opens the browser's file chooser for `accept` (an `<input type=file>` list) and resolves with the chosen file, or null if cancelled. */
export async function pickFile(accept: string): Promise<File | null> {
  return (await choose(accept, false))[0] ?? null;
}

/** The same for one or more files: an empty list if cancelled. */
export function pickFiles(accept: string): Promise<File[]> {
  return choose(accept, true);
}

function choose(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = "none";
    const done = (files: File[]) => { input.remove(); resolve(files); };
    input.addEventListener("change", () => done(Array.from(input.files ?? [])));
    input.addEventListener("cancel", () => done([]));
    document.body.appendChild(input);
    input.click();
  });
}
