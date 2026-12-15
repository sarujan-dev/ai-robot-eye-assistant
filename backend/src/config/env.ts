import { config as loadDotenv } from "dotenv";
import { z } from "zod";

// Shared settings live in the repository-root .env; backend/.env (optional) overrides them.
loadDotenv({ path: [".env", "../.env"], quiet: true });

/**
 * All backend configuration comes from environment variables and is validated at startup.
 * Nothing here is ever sent to tablets.
 */
/** An empty `KEY=` line in .env means "not set". */
const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  // HTTPS (Phase 10). Both set → the backend serves HTTPS. Tablets need HTTPS to use the microphone over Wi-Fi.
  TLS_CERT_FILE: z.string().optional(),
  TLS_KEY_FILE: z.string().optional(),
  // Public CA certificate offered for download on the setup port, so tablets can trust TLS_CERT_FILE.
  TLS_CA_FILE: z.string().optional(),
  // Plain-HTTP setup port: serves only the CA certificate and a setup page, and redirects everything else to HTTPS.
  SETUP_HTTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  // Built tablet app (frontend `npm run build:static` → out-build/). Set → served at / on the same origin as the API.
  FRONTEND_DIR: z.string().optional(),

  /** Comma-separated list of allowed browser origins (the frontend's HTTPS URL). */
  CORS_ORIGINS: z.string().default("https://localhost:3000"),

  DATABASE_URL: z.string().default("file:./dev.db"),
  STORAGE_DIR: z.string().default("../storage/audio"),
  AUDIO_RETENTION_MINUTES: z.coerce.number().int().positive().default(30),
  /** Lifetime of signed audio download URLs. */
  AUDIO_URL_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  /** Optional fixed signing key (≥32 chars). If unset, a random key is generated at startup. */
  AUDIO_URL_SECRET: z.string().min(32).optional(),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(5 * 1024 * 1024),
  MAX_RECORDING_SECONDS: z.coerce.number().int().positive().default(60),

  /** Internal Python service; bound to localhost only. */
  AI_SERVICE_URL: z.string().url().default("http://127.0.0.1:8001"),

  // Request queue
  QUEUE_MAX_SIZE: z.coerce.number().int().positive().default(20),
  /** Requests processed at once. 1 = one question at a time (owner decision). 4 was measured to work (docs/HARDWARE.md). */
  QUEUE_CONCURRENCY: z.coerce.number().int().positive().default(1),
  /** Transcriptions sent to the AI service at once (match AI_WHISPER_WORKERS). */
  STT_PARALLEL: z.coerce.number().int().positive().max(4).default(2),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),

  // Claude Code CLI adapter
  CLAUDE_CLI_PATH: z.string().default("claude"),
  CLAUDE_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  /** Model alias or full name passed to `claude --model`. */
  CLAUDE_MODEL: z.string().regex(/^[a-z0-9.\-\[\]]+$/i).default("sonnet"),
  /** "off": answers fail honestly with not_ready (e.g. tests, or no CLI login on this machine). */
  CLAUDE_ENABLED: z.enum(["on", "off"]).default("on"),
  /** "on": Cara and Mira answer only Chemistry, Budget 2027 and Eastern Province tourism (local documents, no web). */
  ROBOT_TOPICS_ONLY: z.enum(["on", "off"]).default("on"),
  /** "on": Cara answers only Chemistry; Mira only the National Budget 2027 and Eastern Province tourism. */
  ROBOT_TOPIC_SPLIT: z.enum(["on", "off"]).default("on"),
  /** "on": only English questions are answered; Tamil/Sinhala questions get one English sentence. */
  ROBOT_ENGLISH_ONLY: z.enum(["on", "off"]).default("on"),
  /** Model for the one-word topic check of questions the topic router did not place. */
  ROBOT_SCOPE_MODEL: z.string().regex(/^[a-z0-9.\-\[\]]+$/i).default("haiku"),
  /** "off": answers are text only (no voice output). */
  TTS_ENABLED: z.enum(["on", "off"]).default("on"),
  CLAUDE_MAX_HISTORY_TURNS: z.coerce.number().int().nonnegative().default(6),
  /** Empty, isolated working directory the CLI runs in (no project files). */
  CLAUDE_WORKDIR: z.string().default("../.claude-sandbox"),

  // Web search for current / specific factual questions (backend only; never sent to tablets).
  /** "claude": the Claude Code CLI's own WebSearch tool (no key, uses the CLI login). "tavily": Tavily API (needs WEB_SEARCH_API_KEY). "off": no search. */
  /** Local chemistry knowledge base in the AI service (chemistry/README.md). "off" = chemistry questions take the normal path. */
  CHEMISTRY_ENABLED: z.enum(["on", "off"]).default("on"),
  CHEMISTRY_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),
  /** Visual lessons (animations, verified videos) for practical chemistry questions. "off" = spoken answers only. */
  CHEMISTRY_VISUAL_ENABLED: z.enum(["on", "off", "true", "false"]).default("on").transform((v) => (v === "true" ? "on" : v === "false" ? "off" : v)),
  /** The local lesson video library (chemistry/visual_learning/README.md); videos are served only from inside it. */
  CHEMISTRY_VIDEO_DIR: z.string().default("../chemistry/videos"),
  WEB_SEARCH_PROVIDER: z.enum(["claude", "tavily", "off"]).default("claude"),
  WEB_SEARCH_API_KEY: z.preprocess(emptyToUndefined, z.string().min(8).optional()),
  /** Default: 45000 for "claude" (it searches and reads), 10000 for "tavily". */
  WEB_SEARCH_TIMEOUT_MS: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
  WEB_SEARCH_MAX_RESULTS: z.coerce.number().int().min(1).max(10).default(5),
  /** Seconds a search result may be reused for stable facts (0 = never). Officials: at most 10 min; news/weather: at most 2 min. */
  WEB_SEARCH_CACHE_TTL: z.coerce.number().int().nonnegative().default(3600),
  /** Model for the "claude" search provider (searching and extracting; the answer itself uses CLAUDE_MODEL). */
  WEB_SEARCH_CLAUDE_MODEL: z.string().regex(/^[a-z0-9.\-\[\]]+$/i).default("haiku"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(12),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    // Report which keys are invalid, never their values.
    const keys = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid configuration for: ${keys}`);
  }
  if (parsed.data.WEB_SEARCH_PROVIDER === "tavily" && !parsed.data.WEB_SEARCH_API_KEY) {
    throw new Error("Invalid configuration for: WEB_SEARCH_API_KEY (required when WEB_SEARCH_PROVIDER=tavily)");
  }
  if (Boolean(parsed.data.TLS_CERT_FILE) !== Boolean(parsed.data.TLS_KEY_FILE)) {
    throw new Error("Invalid configuration for: TLS_CERT_FILE, TLS_KEY_FILE (set both or neither)");
  }
  return parsed.data;
}

export const env = loadEnv();
