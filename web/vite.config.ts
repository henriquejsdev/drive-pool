// language: TypeScript, file: web/vite.config.ts
// *base "./" so the daemon can serve dist from any prefix; the dev proxy keeps the browser
//  same-origin, which is why the daemon needs no CORS at all.*
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  base: "./",
  server: {
    proxy: {
      "/accounts": "http://127.0.0.1:7331",
      "/files": "http://127.0.0.1:7331",
      "/status": "http://127.0.0.1:7331",
      "/health": "http://127.0.0.1:7331",
      "/auth": "http://127.0.0.1:7331",
    },
  },
});
