import { useRef, type ComponentProps } from "react";
import { Button } from "@/ui/ds";

/**
 * A button that asks for a file. The browser's own field speaks the browser's language ("No file chosen") and looks like
 * nothing else here. It is emptied after each choice, so the same file can be chosen again.
 */
export function FileButton({ label, accept, onFile, ...button }: {
  /** What the file is, for the field itself. */
  label: string;
  accept: string;
  onFile: (file: File) => void;
} & Omit<ComponentProps<typeof Button>, "onPress">) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={field} type="file" accept={accept} aria-label={label} className="hidden"
        onChange={(e) => { const file = e.target.files?.[0]; if (file) onFile(file); e.target.value = ""; }} />
      <Button {...button} onPress={() => field.current?.click()} />
    </>
  );
}
