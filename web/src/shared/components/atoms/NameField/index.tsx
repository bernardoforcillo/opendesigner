import { cls } from "@/ui/ds";

/**
 * The name of something in a dialog (a style, a variable, a layer), confirmed with Enter or on leaving. An empty one is
 * no name: the field takes back the one it had. It used to stay blank over a thing that kept its name.
 */
export function NameField({ label, name, className = cls.input, onRename }: {
  /** Accessible name, already translated. */
  label: string;
  name: string;
  className?: string;
  /** Told once, with a trimmed name that is not empty and not the same. */
  onRename: (name: string) => void;
}) {
  return (
    <input
      // By name, so that a rename from elsewhere (an undo, another person) shows.
      key={name} aria-label={label} className={className} defaultValue={name} maxLength={80}
      onBlur={(e) => {
        const typed = e.target.value.trim();
        if (typed !== "" && typed !== name) onRename(typed);
        else e.target.value = name;
      }}
      onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
    />
  );
}
