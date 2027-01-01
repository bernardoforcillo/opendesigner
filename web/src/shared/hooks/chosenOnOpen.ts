import { useEffect, type Dispatch, type SetStateAction } from "react";

/**
 * A window with a list and the entry being edited opens ON an entry: the one in use by what is selected, else the
 * last one looked at, else the first. It opened on "select one", half empty, however many there were.
 *
 * Only on opening: after a deletion nothing is chosen, so that a second press does not take the next one too.
 */
export function useChosenOnOpen(isOpen: boolean, setChosen: Dispatch<SetStateAction<string | null>>, inUse: string | null | undefined, ids: readonly string[]): void {
  useEffect(() => {
    if (isOpen) setChosen((last) => [inUse, last, ids[0]].find((id) => id != null && ids.includes(id)) ?? null);
    // What the list holds while the window is open does not move the choice.
  }, [isOpen, setChosen]);
}
