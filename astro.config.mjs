// @ts-check
import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";

// https://astro.build/config
// A plain static build into dist/, which Cloudflare Pages serves as it is.
// Every page is made at build time, so no adapter is needed. React draws the
// shadcn/ui components and the tools; whatever runs in the browser (the
// tools, the slideshows, the dialogs) is hydrated with client:* directives.
// The download counts are the one thing asked for live: functions/api/counts.ts.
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
      ],
    },
  },
});
