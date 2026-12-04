import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const resolvePackage = createRequire(import.meta.url).resolve;

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: "clipforge-ocr-languages",
    apply: "build",
    buildStart() {
      for (const language of ["chi_sim", "eng"]) {
        const file = `${language}.traineddata.gz`;
        this.emitFile({
          type: "asset",
          fileName: `assets/ocr/${file}`,
          source: readFileSync(resolvePackage(`@tesseract.js-data/${language}/4.0.0_best_int/${file}`)),
        });
      }
      for (const [fileName, source] of [
        ["tesseract-js.LICENSE.md", "tesseract.js/LICENSE.md"],
        ["worker.NOTICES.txt", "tesseract.js/dist/worker.min.js.LICENSE.txt"],
        ["tesseract-core.LICENSE.txt", "tesseract.js-core/LICENSE"],
      ]) {
        this.emitFile({
          type: "asset", fileName: `assets/ocr/${fileName}`,
          source: readFileSync(resolvePackage(source)),
        });
      }
    },
  }],
  root: ".",
  publicDir: "public",
  build: {
    outDir: "dist/ui",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:3789",
      "/__motion": "http://127.0.0.1:3789",
    },
  },
});
