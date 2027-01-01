import { useEffect, useState } from "react";

/**
 * The id of what was made by the last press, for the one render in which its name field appears (`isNew` of NameField):
 * picked again later, or with the window opened again, it is no longer new and its name does not take the focus.
 */
export function useJustMade(): [string | null, (id: string) => void] {
  const [made, setMade] = useState<string | null>(null);
  // The field's own effect has run by now: a child's comes before its parent's.
  useEffect(() => { if (made !== null) setMade(null); }, [made]);
  return [made, setMade];
}
