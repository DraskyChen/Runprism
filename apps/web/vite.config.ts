import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    strictPort: true,
    proxy: {
      "/healthz": "http://127.0.0.1:4318",
      "/api": "http://127.0.0.1:4318",
      "/auth": {
        target: "http://127.0.0.1:4318",
        changeOrigin: false,
      },
    },
  },
});

