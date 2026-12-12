/** Phase 10: HTTPS, the tablet app served from the backend, and the plain-HTTP setup port. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../src/config/env.js";
import { createSetupServer } from "../src/web.js";
import { startTestServer, type TestServer } from "./helpers.js";

const dir = mkdtempSync(join(tmpdir(), "robot-eye-web-"));
const f = (n: string) => join(dir, n);

/** A throwaway CA + localhost certificate, made with the same openssl commands as scripts/make-certs.sh. */
function makeCerts() {
  const o = (...a: string[]) => execFileSync("openssl", a, { stdio: "pipe" });
  o("req", "-x509", "-new", "-nodes", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-days", "1",
    "-keyout", f("ca.key"), "-out", f("ca.crt"), "-subj", "/CN=test ca", "-addext", "basicConstraints=critical,CA:TRUE");
  o("req", "-new", "-nodes", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-keyout", f("server.key"), "-out", f("server.csr"), "-subj", "/CN=localhost");
  writeFileSync(f("ext"), "subjectAltName=IP:127.0.0.1,DNS:localhost\n");
  o("x509", "-req", "-in", f("server.csr"), "-CA", f("ca.crt"), "-CAkey", f("ca.key"), "-CAcreateserial", "-days", "1", "-extfile", f("ext"), "-out", f("server.crt"));
}

function makeApp() {
  const app = f("app");
  mkdirSync(join(app, "_next", "static"), { recursive: true });
  writeFileSync(join(app, "index.html"), "<!DOCTYPE html><title>robot eye app</title>");
  writeFileSync(join(app, "_next", "static", "a.js"), "console.log(1)");
  writeFileSync(join(app, ".env"), "SECRET=should-never-be-served");
}

interface Res { status: number; headers: Record<string, string | string[] | undefined>; body: string }
function get(url: string, opts: { ca?: Buffer } = {}): Promise<Res> {
  const req = url.startsWith("https:") ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const r = req(url, { ca: opts.ca }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    r.on("error", reject);
    r.end();
  });
}

let s: TestServer;
let ca: Buffer;
beforeAll(async () => {
  makeCerts();
  makeApp();
  ca = readFileSync(f("ca.crt"));
  s = await startTestServer({ env: { TLS_CERT_FILE: f("server.crt"), TLS_KEY_FILE: f("server.key"), FRONTEND_DIR: f("app") } });
});
afterAll(async () => {
  await s.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("HTTPS backend", () => {
  it("serves the API over HTTPS, trusted through the CA", async () => {
    expect(s.base.startsWith("https://")).toBe(true);
    const r = await get(`${s.base}/api/health`, { ca });
    expect(r.status).toBe(200);
  });

  it("is refused by a client that does not trust the CA", async () => {
    await expect(get(`${s.base}/api/health`)).rejects.toThrow(/self[- ]signed|unable to verify|certificate/i);
  });

  it("serves the tablet app with a strict, same-origin security policy", async () => {
    const r = await get(`${s.base}/`, { ca });
    expect(r.status).toBe(200);
    expect(r.body).toContain("robot eye app");
    const csp = String(r.headers["content-security-policy"]);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(r.headers["permissions-policy"]).toContain("microphone=(self)");
    expect(r.headers["cache-control"]).toBe("no-cache");
    const asset = await get(`${s.base}/_next/static/a.js`, { ca });
    expect(asset.headers["cache-control"]).toContain("immutable");
  });

  it("never serves dotfiles or paths outside the app, and the API still wins over the app", async () => {
    expect((await get(`${s.base}/.env`, { ca })).status).toBe(404);
    for (const p of ["/../package.json", "/%2e%2e/package.json", "/..%2fpackage.json"]) {
      const r = await get(`${s.base}${p}`, { ca });
      expect(r.status).toBe(404);
      expect(r.body).not.toContain("robot-eye");
    }
    const api = await get(`${s.base}/api/nope`, { ca });
    expect(api.status).toBe(404);
    expect(api.body).not.toContain("robot eye app");
  });
});

describe("configuration", () => {
  it("refuses a certificate without its key (and vice versa)", () => {
    expect(() => loadEnv({ TLS_CERT_FILE: "a.crt" } as NodeJS.ProcessEnv)).toThrow(/TLS_CERT_FILE, TLS_KEY_FILE/);
    expect(() => loadEnv({ TLS_KEY_FILE: "a.key" } as NodeJS.ProcessEnv)).toThrow(/TLS_CERT_FILE, TLS_KEY_FILE/);
  });
});

describe("setup port (plain HTTP)", () => {
  let setup: Server;
  let base: string;
  beforeAll(async () => {
    setup = createSetupServer({ httpsPort: 4443, caFile: f("ca.crt") });
    await new Promise<void>((r) => setup.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(setup.address() as AddressInfo).port}`;
  });
  afterAll(() => void setup.close());

  it("offers the public CA certificate and a setup page", async () => {
    const page = await get(`${base}/`);
    expect(page.status).toBe(200);
    expect(page.body).toContain("https://127.0.0.1:4443/");
    const crt = await get(`${base}/robot-eye-ca.crt`);
    expect(crt.status).toBe(200);
    expect(crt.body).toBe(ca.toString());
    expect(crt.body).not.toMatch(/PRIVATE KEY/);
  });

  it("redirects everything else to HTTPS: no API over plain HTTP", async () => {
    for (const p of ["/api/health", "/api/session/create", "/index.html", "/certs/ca.key"]) {
      const r = await get(`${base}${p}`);
      expect(r.status).toBe(301);
      expect(r.headers.location).toBe("https://127.0.0.1:4443/");
    }
  });

  it("refuses to start if pointed at a private key instead of a certificate", () => {
    expect(() => createSetupServer({ httpsPort: 4443, caFile: f("ca.key") })).toThrow(/never a private key/);
  });
});
