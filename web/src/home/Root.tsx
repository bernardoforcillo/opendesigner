import { useMemo, type ReactNode } from "react";
import type { RouterHistory } from "@tanstack/react-router";
import { I18nProvider } from "react-aria-components";
import { AppRouter, createAppRouter } from "@/home/router";
import { useLanguage } from "@/i18n";

// THE ROOT: mounts the router (see router.tsx), which chooses between Home and
// editor from the URL path: `/` is the Home, `/doc/<id>` the editor. The shared
// links, the browser's Back button and "Back to Home" all work for the same reason.

export { documentTitleFor } from "@/home/title";

export function Root({ editor, home, history }: { editor?: ReactNode; home?: ReactNode; history?: RouterHistory } = {}) {
  const router = useMemo(() => createAppRouter({ editor, home, history }), []); // eslint-disable-line react-hooks/exhaustive-deps
  // The components' own words (what a screen reader hears: "Greeting selected.", "Dismiss") come from react-aria,
  // which followed the browser's language and not the one chosen here: an interface set to German on an English
  // browser spoke English. It is told the language in force.
  const lang = useLanguage((st) => st.lang);
  return <I18nProvider locale={ARIA_LOCALE[lang] ?? lang}><AppRouter router={router} /></I18nProvider>;
}

/** react-aria names Simplified Chinese by region; the other codes are the same as ours. */
const ARIA_LOCALE: Record<string, string> = { "zh-Hans": "zh-CN" };
