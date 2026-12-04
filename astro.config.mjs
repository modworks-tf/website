// @ts-check
import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";

// https://astro.build/config
// A plain static build into dist/, which Cloudflare Pages serves as it is.
// Every page is made at build time, so no adapter is needed. React is only
// used to render shadcn/ui components; the few that need to run in the
// browser (the accordion, the dialog) are hydrated with client:* directives.
export default defineConfig({
  site: "https://modworks.tf",
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    // The dev server otherwise serves react-dom/client unbundled (CommonJS),
    // and the islands fail to hydrate with "no export named createRoot".
    optimizeDeps: {
      include: [
        "@astrojs/react-renderer/client.js",
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "radix-ui",
        "@phosphor-icons/react",
      ],
    },
  },
});
