-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_VoiceRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "languageHint" TEXT NOT NULL DEFAULT 'auto',
    "transcript" TEXT,
    "detectedLanguage" TEXT,
    "languageConfidence" REAL,
    "responseLanguage" TEXT,
    "responseText" TEXT,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "uploadMs" INTEGER,
    "preprocessMs" INTEGER,
    "sttMs" INTEGER,
    "llmMs" INTEGER,
    "ttsMs" INTEGER,
    "totalMs" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    CONSTRAINT "VoiceRequest_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_VoiceRequest" ("completedAt", "createdAt", "detectedLanguage", "errorCode", "errorMessage", "id", "idempotencyKey", "languageConfidence", "llmMs", "preprocessMs", "responseLanguage", "responseText", "sessionId", "status", "sttMs", "totalMs", "transcript", "ttsMs", "uploadMs") SELECT "completedAt", "createdAt", "detectedLanguage", "errorCode", "errorMessage", "id", "idempotencyKey", "languageConfidence", "llmMs", "preprocessMs", "responseLanguage", "responseText", "sessionId", "status", "sttMs", "totalMs", "transcript", "ttsMs", "uploadMs" FROM "VoiceRequest";
DROP TABLE "VoiceRequest";
ALTER TABLE "new_VoiceRequest" RENAME TO "VoiceRequest";
CREATE INDEX "VoiceRequest_status_createdAt_idx" ON "VoiceRequest"("status", "createdAt");
CREATE UNIQUE INDEX "VoiceRequest_sessionId_idempotencyKey_key" ON "VoiceRequest"("sessionId", "idempotencyKey");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
