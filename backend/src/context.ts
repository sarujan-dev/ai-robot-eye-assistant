import { resolve } from "node:path";
import type { Logger } from "pino";
import type { Env } from "./config/env.js";
import { createDb, type Db } from "./database/client.js";
import { AudioStore } from "./services/audioStore.js";
import { CleanupService } from "./services/cleanupService.js";
import { ConversationService } from "./services/conversationService.js";
import { randomToken, UrlSigner } from "./services/crypto.js";
import { Gate } from "./queue/gate.js";
import { AiServiceClient } from "./services/aiServiceClient.js";
import { GreetingService } from "./services/greetingService.js";
import { ClaudeCliAnswerer } from "./services/claudeCliAnswerer.js";
import { HttpChemistryClient } from "./services/chemistry.js";
import { ClaudeCliSearchProvider, TavilyProvider, WebSearchService } from "./services/webSearch.js";
import { AiServiceRecognizer, AiServiceSynthesizer, NotReadyStage, StagedPipeline, type VoicePipeline } from "./services/pipeline.js";
import { SessionService } from "./services/sessionService.js";
import { TabletService } from "./services/tabletService.js";
import { VoiceService } from "./services/voiceService.js";
import type { Notifier } from "./sockets/notifier.js";

/** Every long-lived component, built once and passed to routes and sockets. */
export interface AppContext {
  env: Env;
  log: Logger;
  db: Db;
  store: AudioStore;
  tablets: TabletService;
  sessions: SessionService;
  conversations: ConversationService;
  voice: VoiceService;
  cleanup: CleanupService;
  signer: UrlSigner;
  /** Chemistry module client (undefined when CHEMISTRY_ENABLED=off). */
  chemistry?: HttpChemistryClient;
  notifier: Notifier;
  greetings: GreetingService;
  startedAt: Date;
}

export async function createContext(
  env: Env,
  log: Logger,
  notifier: Notifier,
  /** `pipeline` may be a factory, so a replacement can use this context's audio store. */
  overrides: { pipeline?: VoicePipeline | ((store: AudioStore) => VoicePipeline); db?: Db } = {},
): Promise<AppContext> {
  const db = overrides.db ?? createDb(env.DATABASE_URL);
  const store = new AudioStore(env.STORAGE_DIR);
  await store.init();
  const signer = new UrlSigner(env.AUDIO_URL_SECRET ?? randomToken(32));
  const conversations = new ConversationService(db);
  const aiService = new AiServiceClient(env.AI_SERVICE_URL);
  const chemistry = env.CHEMISTRY_ENABLED === "on" ? new HttpChemistryClient(env.AI_SERVICE_URL, env.CHEMISTRY_TIMEOUT_MS) : undefined;
  let answerer: ClaudeCliAnswerer | NotReadyStage = new NotReadyStage("Answering");
  if (env.CLAUDE_ENABLED === "on") {
    const cli = new ClaudeCliAnswerer({
      cliPath: env.CLAUDE_CLI_PATH,
      model: env.CLAUDE_MODEL,
      timeoutMs: env.CLAUDE_TIMEOUT_MS,
      workdir: resolve(env.CLAUDE_WORKDIR),
      maxHistoryTurns: env.CLAUDE_MAX_HISTORY_TURNS,
      history: (sessionId, n) => conversations.history(sessionId, n),
      search: createWebSearch(env),
      // Sources behind each answer are kept in the server log, so answers can be audited.
      onSearch: (audit) => log.info({ search: audit }, audit.error ? "web search failed" : "web search"),
      chemistry,
      chemistryVisual: env.CHEMISTRY_VISUAL_ENABLED === "on",
      onChemistry: (audit) => log.info({ chemistry: audit }, audit.error ? "chemistry module unavailable" : "chemistry answer"),
      topicsOnly: env.ROBOT_TOPICS_ONLY === "on",
      englishOnly: env.ROBOT_ENGLISH_ONLY === "on",
      topicSplit: env.ROBOT_TOPIC_SPLIT === "on",
      scopeModel: env.ROBOT_SCOPE_MODEL,
      onScope: (audit) => log.info({ scope: audit }, "topic check"),
    });
    await cli.init();
    answerer = cli;
  }
  const voice = new VoiceService(
    db,
    store,
    (typeof overrides.pipeline === "function" ? overrides.pipeline(store) : overrides.pipeline) ??
      new StagedPipeline(
        new AiServiceRecognizer(aiService),
        answerer,
        env.TTS_ENABLED === "on" ? new AiServiceSynthesizer(aiService, store) : null,
        // Speech recognition and synthesis are CPU-bound: limited and first come first served, while other
        // requests' Claude calls overlap with them. STT_PARALLEL must match the AI service's AI_WHISPER_WORKERS.
        { stt: new Gate(env.STT_PARALLEL), tts: new Gate(1) },
      ),
    notifier,
    conversations,
    signer,
    {
      audioRetentionMinutes: env.AUDIO_RETENTION_MINUTES,
      audioUrlTtlSeconds: env.AUDIO_URL_TTL_SECONDS,
      queue: { concurrency: env.QUEUE_CONCURRENCY, maxSize: env.QUEUE_MAX_SIZE, timeoutMs: env.REQUEST_TIMEOUT_MS },
    },
    log,
  );
  return {
    env,
    log,
    db,
    store,
    tablets: new TabletService(db),
    sessions: new SessionService(db, env.SESSION_TTL_HOURS),
    conversations,
    voice,
    cleanup: new CleanupService(db, store, log),
    signer,
    chemistry,
    notifier,
    greetings: new GreetingService(env.TTS_ENABLED === "on" ? (text, lang, signal, voice) => aiService.synthesize(text, lang, signal, voice) : null, log),
    startedAt: new Date(),
  };
}

function createWebSearch(env: Env): WebSearchService | undefined {
  if (env.WEB_SEARCH_PROVIDER === "off") return undefined;
  const provider =
    env.WEB_SEARCH_PROVIDER === "tavily"
      ? new TavilyProvider(env.WEB_SEARCH_API_KEY!)
      : new ClaudeCliSearchProvider({ cliPath: env.CLAUDE_CLI_PATH, model: env.WEB_SEARCH_CLAUDE_MODEL, workdir: resolve(env.CLAUDE_WORKDIR) });
  return new WebSearchService({
    provider,
    timeoutMs: env.WEB_SEARCH_TIMEOUT_MS ?? (env.WEB_SEARCH_PROVIDER === "tavily" ? 10_000 : 45_000),
    maxResults: env.WEB_SEARCH_MAX_RESULTS,
    cacheTtlSeconds: env.WEB_SEARCH_CACHE_TTL,
  });
}
