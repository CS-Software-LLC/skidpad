import { defineConfig } from "vite";

// Link previews need absolute addresses. The deploy sets SITE_URL to whatever
// address GitHub Pages serves the site from.
const siteUrl = (process.env.SITE_URL ?? "https://skidpad.dev").replace(/\/$/, "");
const commit = (process.env.GITHUB_SHA ?? "local").slice(0, 10);

export default defineConfig({
  base: "./",
  build: { outDir: "dist", target: "es2022" },
  plugins: [
    {
      name: "site-values",
      transformIndexHtml: (html) =>
        html.replaceAll("__SITE_URL__", siteUrl).replaceAll("__COMMIT__", commit),
    },
  ],
});
