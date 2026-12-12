import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { defineConfig, Plugin } from "vite";
import react from "@vitejs/plugin-react";

function fastVrmPlugin(): Plugin {
  const cache = new Map<string, { raw: Buffer; gz: Buffer }>();

  // Prevent Node.js from crashing on abrupt WebSocket ECONNRESET from OBS/browser disconnects
  if (!(globalThis as any).__zuzukiErrGuard) {
    (globalThis as any).__zuzukiErrGuard = true;
    process.on("uncaughtException", (err: any) => {
      if (err?.code === "ECONNRESET" || err?.code === "EPIPE") return;
      console.error(err);
    });
  }

  const attachModelMiddleware = (middlewares: { use: Function }, route: string, fileRel: string) => {
    middlewares.use(route, (req: any, res: any, next: any) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      const filePath = path.resolve(__dirname, fileRel);
      if (!fs.existsSync(filePath)) return next();

      let entry = cache.get(route);
      if (!entry) {
        const raw = fs.readFileSync(filePath);
        entry = { raw, gz: zlib.gzipSync(raw, { level: 6 }) };
        cache.set(route, entry);
      }

      const acceptsGzip = String(req.headers["accept-encoding"] || "").includes("gzip");
      res.setHeader("Content-Type", "model/gltf-binary");
      res.setHeader("Cache-Control", "public, max-age=604800");
      res.setHeader("Vary", "Accept-Encoding");

      if (acceptsGzip) {
        res.setHeader("Content-Encoding", "gzip");
        res.setHeader("Content-Length", String(entry.gz.length));
        res.end(req.method === "HEAD" ? undefined : entry.gz);
      } else {
        res.setHeader("Content-Length", String(entry.raw.length));
        res.end(req.method === "HEAD" ? undefined : entry.raw);
      }
    });
  };

  return {
    name: "fast-vrm-cache",
    configureServer(server) {
      attachModelMiddleware(server.middlewares, "/avatar.vrm", "public/avatar.vrm");
      attachModelMiddleware(server.middlewares, "/avatar.glb", "public/avatar.glb");
    },
    configurePreviewServer(server) {
      attachModelMiddleware(server.middlewares, "/avatar.vrm", "public/avatar.vrm");
      attachModelMiddleware(server.middlewares, "/avatar.glb", "public/avatar.glb");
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
