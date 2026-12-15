/**
 * Tablet administration (run on the laptop):
 *   npm run tablet -- add tablet-1       register and print a one-time pairing link
 *   npm run tablet -- rotate tablet-1    new secret; the old one and its sessions stop working
 *   npm run tablet -- disable tablet-1   block a lost or stolen tablet
 *   npm run tablet -- enable tablet-1
 *   npm run tablet -- list
 */
import { networkInterfaces } from "node:os";
import { env } from "../config/env.js";
import { createDb } from "../database/client.js";
import { TabletService } from "../services/tabletService.js";

function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) return a.address;
  }
  return "localhost";
}

function printPairing(label: string, secret: string) {
  const frontend = process.env.FRONTEND_URL ?? `https://${lanAddress()}:${process.env.HTTPS_PORT ?? 4443}`;
  console.log(`\nTablet ID:     ${label}`);
  console.log(`Pairing code:  ${secret}`);
  console.log(`\nOpen this link once on the tablet to pair it (the code is in the #fragment, never sent to the server),\nor type the tablet ID and pairing code on the tablet's pairing screen:`);
  console.log(`  ${frontend}/#pair=${encodeURIComponent(label)}.${secret}`);
  console.log(`\nThe code is shown only now. After 10 wrong codes, pairing for this tablet locks until the server restarts.\n`);
}

const [command, label] = process.argv.slice(2);
const db = createDb(env.DATABASE_URL);
const tablets = new TabletService(db);

try {
  switch (command) {
    case "add": {
      if (!label) throw new Error("usage: tablet add <label>");
      const t = await tablets.register(label);
      printPairing(t.label, t.secret);
      break;
    }
    case "rotate": {
      if (!label) throw new Error("usage: tablet rotate <label>");
      const t = await tablets.rotate(label);
      printPairing(t.label, t.secret);
      break;
    }
    case "disable":
    case "enable":
      if (!label) throw new Error(`usage: tablet ${command} <label>`);
      await tablets.setEnabled(label, command === "enable");
      console.log(`${label} ${command}d`);
      break;
    case "list":
      console.table(
        (await tablets.list()).map((t) => ({
          label: t.label,
          enabled: t.enabled,
          created: t.createdAt.toISOString(),
          lastSeen: t.lastSeenAt?.toISOString() ?? "never",
        })),
      );
      break;
    default:
      console.log("usage: npm run tablet -- <add|rotate|disable|enable|list> [label]");
      process.exitCode = 1;
  }
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(msg.includes("Unique constraint") ? `A tablet named "${label}" already exists.` : msg);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
