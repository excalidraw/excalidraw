import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 3002,
  },
  optimizeDeps: {
    esbuildOptions: {
      // "Arbitrary module namespace identifier names" need es2022
      // https://github.com/vitejs/vite/issues/13556
      target: "es2022",
    },
  },
});
