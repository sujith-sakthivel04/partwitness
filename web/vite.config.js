import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  server: {
    fs: {
      allow: [".", "../contracts"].map(path => fileURLToPath(new URL(path, import.meta.url))),
    },
  },
  build: {
    rolldownOptions: {
      input: ["index.html", "proof.html", "capture.html", "review.html"].map(page => fileURLToPath(new URL(page, import.meta.url))),
    },
  },
});
