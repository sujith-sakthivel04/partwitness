import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss()],
  server: {
    fs: {
      allow: [".", "../contracts", "../scripts"].map(path => fileURLToPath(new URL(path, import.meta.url))),
    },
  },
  build: {
    rolldownOptions: {
      input: ["index.html", "proof.html", "capture.html", "review.html"].map(page => fileURLToPath(new URL(page, import.meta.url))),
    },
  },
});
