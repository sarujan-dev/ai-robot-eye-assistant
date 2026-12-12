/**
 * Phase 10: serving the tablet app over HTTPS from the backend, and the plain-HTTP setup port.
 * The app is the static export of the frontend, so the tablet loads the page, the API and the live channel
 * from one origin (one certificate, no CORS).
 */
import { readFileSync, existsSync, statSync } from "node:fs";
import { createServer as createPlainServer, type Server as PlainServer } from "node:http";
import { resolve } from "node:path";
import express, { type Express } from "express";

/** Content-Security-Policy for the app's pages. Next.js's static pages bootstrap with inline scripts, hence
 * 'unsafe-inline' for scripts; everything is still restricted to this origin (no third-party code or connections). */
export const APP_CSP = [
  "default-src 'self'",
  // 'wasm-unsafe-eval' lets the on-device wake-word engine (WebAssembly) compile; it does not allow JavaScript eval.
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** Serves the built tablet app. Mounted after /api, so it can never shadow an API route. */
export function serveFrontend(app: Express, dir: string): void {
  const root = resolve(dir);
  if (!existsSync(resolve(root, "index.html"))) {
    throw new Error("FRONTEND_DIR has no index.html: build it with `npm run build:static` in frontend/");
  }
  app.use(
    express.static(root, {
      index: "index.html",
      extensions: ["html"],
      dotfiles: "deny",
      redirect: false,
      setHeaders(res, path) {
        // Hashed build assets never change; pages must always be revalidated so tablets pick up a new build.
        res.setHeader("Cache-Control", path.includes("/_next/static/") ? "public, max-age=31536000, immutable" : "no-cache");
        if (path.endsWith(".html")) {
          res.setHeader("Content-Security-Policy", APP_CSP);
          res.setHeader("Permissions-Policy", "microphone=(self), camera=(), geolocation=()");
        }
      },
    }),
  );
}

const SETUP_PAGE = (httpsUrl: string, hasCa: boolean) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Robot Eye — tablet setup</title>
<style>body{font:18px/1.5 system-ui,sans-serif;background:#030712;color:#e5e7eb;max-width:40rem;margin:2rem auto;padding:0 1rem}
a{color:#67e8f9}ol li{margin:.6rem 0}code{background:#1f2937;padding:.1rem .3rem;border-radius:.25rem}</style></head>
<body><h1>Tablet setup</h1>
${hasCa ? `<ol>
<li><a href="/robot-eye-ca.crt" download>Download the laptop's certificate</a> (do this once per tablet).</li>
<li>Install it: <b>Android</b>: Settings → Security → Encryption &amp; credentials → Install a certificate → CA certificate.
<b>iPad</b>: Settings → Profile Downloaded → Install, then Settings → General → About → Certificate Trust Settings → turn it on.</li>
<li>Then open <a href="${httpsUrl}">${httpsUrl}</a> and scan or open the pairing link.</li>
</ol>` : `<p>Open <a href="${httpsUrl}">${httpsUrl}</a>.</p>`}
</body></html>`;

/**
 * Plain-HTTP setup server. Serves only: the setup page at /, and the PUBLIC CA certificate (never a key).
 * Everything else is redirected to HTTPS. No API, no session, no audio over plain HTTP.
 */
export function createSetupServer(opts: { httpsPort: number; caFile?: string }): PlainServer {
  const ca = opts.caFile ? readFileSync(opts.caFile) : null;
  if (ca && !ca.toString("utf8").startsWith("-----BEGIN CERTIFICATE-----")) {
    throw new Error("TLS_CA_FILE must be a PEM certificate (never a private key)");
  }
  return createPlainServer((req, res) => {
    // The Host header only chooses where to redirect this same client; it is never trusted for anything else.
    const host = (req.headers.host ?? "localhost").replace(/:\d+$/, "").replace(/[^A-Za-z0-9.\-[\]:]/g, "");
    const httpsUrl = `https://${host}:${opts.httpsPort}/`;
    const path = (req.url ?? "/").split("?")[0];
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (req.method === "GET" && path === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" });
      return void res.end(SETUP_PAGE(httpsUrl, Boolean(ca)));
    }
    if (req.method === "GET" && path === "/robot-eye-ca.crt" && ca) {
      res.writeHead(200, { "Content-Type": "application/x-x509-ca-cert", "Content-Disposition": 'attachment; filename="robot-eye-ca.crt"' });
      return void res.end(ca);
    }
    res.writeHead(301, { Location: httpsUrl }).end();
  });
}

export function readTls(certFile: string, keyFile: string): { cert: Buffer; key: Buffer } {
  for (const f of [certFile, keyFile]) {
    if (!existsSync(f) || !statSync(f).isFile()) throw new Error(`TLS file not found: ${f} (run scripts/make-certs.sh)`);
  }
  return { cert: readFileSync(certFile), key: readFileSync(keyFile) };
}
