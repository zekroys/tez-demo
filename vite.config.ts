import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: {
    target: ["chrome111", "edge111", "firefox114", "safari16.4"],
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/zrender/")) return "chart-renderer";
          if (id.includes("/node_modules/echarts/")) return "chart-engine";
        },
      },
    },
  },
  server: { proxy: { "/api": "http://127.0.0.1:8765" } },
});
