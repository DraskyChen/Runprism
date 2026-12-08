import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "next-themes";

import { App } from "./App.js";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { I18nProvider } from "./i18n.js";
import "./styles.css";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("Missing application root");
}

createRoot(root).render(
  <StrictMode>
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      storageKey="runprism-theme"
      enableSystem={false}
      disableTransitionOnChange
    >
      <I18nProvider>
        <TooltipProvider>
          <App />
          <Toaster />
        </TooltipProvider>
      </I18nProvider>
    </ThemeProvider>
  </StrictMode>,
);

