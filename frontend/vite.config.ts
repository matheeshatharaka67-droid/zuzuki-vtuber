import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { defineConfig, Plugin } from "vite";
import react from "@vitejs/plugin-react";

function fastVrmPlugin(): Plugin {
  let rawBuf: Buffer | null = null;
  let gzBuf: Buffer | null = null;

  // Prevent Node.js from crashing on abrupt WebSocket ECONNRESET from OBS/browser disconnects
  if (!(globalThis as any).__zuzukiErrGuard) {
    (globalThis as any).__zuzukiErrGuard = true;
    process.on("uncaughtException", (err: any) => {
      if (err?.code === "ECONNRESET" || err?.code === "EPIPE") return;
      console.error(err);
    });
  }

  const attachVrmMiddleware = (middlewares: { use: Function }) => {
    middlewares.use("/avatar.vrm", (req: any, res: any, next: any) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      const filePath = path.resolve(__dirname, "public/avatar.vrm");
      if (!fs.existsSync(filePath)) return next();

      if (!rawBuf) {
        rawBuf = fs.readFileSync(filePath);
        gzBuf = zlib.gzipSync(rawBuf, { level: 6 });
      }

      const acceptsGzip = String(req.headers["accept-encoding"] || "").includes("gzip");
      res.setHeader("Content-Type", "model/gltf-binary");
      res.setHeader("Cache-Control", "public, max-age=604800");
      res.setHeader("Vary", "Accept-Encoding");

      if (acceptsGzip && gzBuf) {
        res.setHeader("Content-Encoding", "gzip");
        res.setHeader("Content-Length", String(gzBuf.length));
        res.end(req.method === "HEAD" ? undefined : gzBuf);
      } else {
        res.setHeader("Content-Length", String(rawBuf.length));
        res.end(req.method === "HEAD" ? undefined : rawBuf);
      }
    });
  };

  return {
    name: "fast-vrm-cache",
    configureServer(server) {
      attachVrmMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachVrmMiddleware(server.middlewares);
    },
  };
}

const serverConfig = {
  host: "0.0.0.0",
  port: 5173,
  allowedHosts: true as const,
  proxy: {
    "/api": "http://localhost:8000",
    "/health": "http://localhost:8000",
    "/ws": {
      target: "ws://localhost:8000",
      ws: true,
    },
  },
};

export default defineConfig({
  plugins: [react(), fastVrmPlugin()],
  server: serverConfig,
  preview: serverConfig,
});
