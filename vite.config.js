import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

function normalizeBasePath(value) {
  const trimmed = String(value || "/").trim();
  if (!trimmed || trimmed === "/") return "/";
  return `/${trimmed.replace(/^\/+|\/+$/g, "")}/`;
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const devApiTarget = String(env.DEV_API_TARGET || "").trim();
  const base = normalizeBasePath(process.env.VITE_APP_BASE_PATH || env.VITE_APP_BASE_PATH || '/power-tool/');
  if (command === "serve" && !devApiTarget) {
    throw new Error("DEV_API_TARGET is required in .env.");
  }

  const server = {
    host: "0.0.0.0",
    port: Number(env.VITE_DEV_PORT || 5173)
  };
  if (command === "serve") {
    server.proxy = {
      [base.replace(/\/$/, '') + '/api']: {
        target: devApiTarget,
        changeOrigin: true
      }
    };
  }

  return {
    base,
    plugins: [react()],
    server
  };
});
