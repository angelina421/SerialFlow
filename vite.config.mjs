import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Tauri points at this exact address. Fail if it is occupied instead of using another port.
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
});
