import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiTarget = env.API_PROXY_TARGET || "http://localhost:3001";
  const apiProxy = { "/api": { target: apiTarget } };

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL(".", import.meta.url)),
      },
    },
    server: {
      host: "0.0.0.0",
      proxy: apiProxy,
    },
    preview: {
      host: "0.0.0.0",
      proxy: apiProxy,
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            const moduleId = id.replaceAll("\\", "/");

            if (
              moduleId.includes("/node_modules/react/") ||
              moduleId.includes("/node_modules/react-dom/") ||
              moduleId.includes("/node_modules/scheduler/")
            ) {
              return "react-vendor";
            }

            if (
              moduleId.includes("/node_modules/react-router/") ||
              moduleId.includes("/node_modules/react-router-dom/") ||
              moduleId.includes("/node_modules/@remix-run/router/")
            ) {
              return "router-vendor";
            }

            if (moduleId.includes("/node_modules/@supabase/")) {
              return "supabase-vendor";
            }

            if (moduleId.includes("/node_modules/motion/")) {
              return "motion-vendor";
            }

            if (moduleId.includes("/node_modules/recharts/")) {
              return "charts-vendor";
            }

            if (moduleId.includes("/@animateicons/react/dist/chunk-")) {
              return "animateicons-runtime";
            }

            if (moduleId.includes("/@animateicons/react/dist/lucide.js")) {
              return "animateicons-lucide";
            }

            if (moduleId.includes("/node_modules/tailwind-merge/")) {
              return "tailwind-merge";
            }
          },
        },
      },
    },
  };
});
