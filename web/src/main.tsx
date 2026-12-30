import { StrictMode } from "react";
import { initTheme } from "@/ui/shell/theme";
import { initLanguage } from "@/i18n";
import { createRoot } from "react-dom/client";
import { keepKeysInDialog } from "@/shared/dialogs";
import { Root } from "@/home/Root";
import "@/index.css";

initTheme();
keepKeysInDialog();
// The root chooses between Home and the editor from the URL path (home/Root.tsx).
// It is drawn once the catalog of the language in force has arrived, so a non-English
// interface never flashes English; initLanguage() never rejects and waits at most three seconds.
void initLanguage().then(() => {
  createRoot(document.getElementById("root")!).render(<StrictMode><Root /></StrictMode>);
});
