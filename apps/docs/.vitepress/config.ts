import { defineConfig } from "vitepress";

// The sandbox sits next to the docs on the site, outside VitePress's base.
const siteUrl = process.env.SITE_URL ?? "https://cs-software-llc.github.io/skidpad";

export default defineConfig({
  title: "Skidpad",
  description: "Deterministic, sim-grade vehicle physics for the web.",
  base: process.env.DOCS_BASE ?? "/",
  cleanUrls: true,
  transformPageData(page) {
    if (page.relativePath !== "index.md") return;
    page.frontmatter.hero.actions.push({
      theme: "alt",
      text: "Try the sandbox",
      link: `${siteUrl}/sandbox/`,
      target: "_self",
    });
  },
  themeConfig: {
    nav: [
      { text: "Guide", link: "/guide/getting-started" },
      { text: "Concepts", link: "/concepts/slip" },
      { text: "Tuning", link: "/tuning/" },
      { text: "Validation", link: "/validation/" },
      { text: "Roadmap", link: "/roadmap" },
      { text: "Sandbox", link: `${siteUrl}/sandbox/`, target: "_self" },
      { text: "GitHub", link: "https://github.com/CS-Software-LLC/skidpad" },
    ],
    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "Getting started", link: "/guide/getting-started" },
          { text: "Vehicle definitions", link: "/guide/definitions" },
          { text: "Cars from figures", link: "/guide/figures" },
          { text: "Driving a Rapier body", link: "/guide/rapier" },
          { text: "Driving a Jolt body", link: "/guide/jolt" },
          { text: "Many cars: LOD and drivers", link: "/guide/scale" },
          { text: "Replays and ghosts", link: "/guide/replays" },
          { text: "Worker mode", link: "/guide/worker" },
          { text: "Determinism contract", link: "/guide/determinism-contract" },
          { text: "Input, wheels and force feedback", link: "/guide/force-feedback" },
          { text: "Tested wheels", link: "/guide/wheels" },
        ],
      },
      {
        text: "Concepts",
        items: [
          { text: "Slip ratio and slip angle", link: "/concepts/slip" },
          { text: "Combined slip", link: "/concepts/combined-slip" },
          { text: "Load transfer", link: "/concepts/load-transfer" },
          { text: "Suspension and the four-wheel model", link: "/concepts/suspension" },
          { text: "Surfaces", link: "/concepts/surfaces" },
          { text: "Tire temperature", link: "/concepts/tire-temperature" },
          { text: "Tire wear", link: "/concepts/tire-wear" },
          { text: "Five road checks per tire", link: "/concepts/tire-contact" },
          { text: "Aerodynamics", link: "/concepts/aero" },
          { text: "Relaxation length", link: "/concepts/relaxation-length" },
          { text: "Why substepping and the chassis proxy", link: "/concepts/substepping" },
        ],
      },
      { text: "Tuning guide", items: [{ text: "Symptom first", link: "/tuning/" }] },
      { text: "Validation", items: [{ text: "Results", link: "/validation/" }] },
      {
        text: "Project",
        items: [
          { text: "Roadmap", link: "/roadmap" },
          {
            text: "Architecture decisions",
            link: "https://github.com/CS-Software-LLC/skidpad/tree/main/docs/adr",
          },
        ],
      },
    ],
    search: { provider: "local" },
    footer: { message: "MIT OR Apache-2.0. Built in public." },
  },
  vite: {
    server: { fs: { allow: ["../.."] } },
    ssr: { noExternal: ["@skidpad/core", "@skidpad/presets"] },
  },
});
