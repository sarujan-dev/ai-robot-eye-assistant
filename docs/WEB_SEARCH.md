# Web search

The robot answers ordinary questions with the Claude Code CLI as before. For questions that need current or
specific facts (who holds an office now, news, weather, contact details) the backend searches the web first and
gives Claude the results. Whisper, TTS, the queue, the database and the tablet UI are unchanged.

## Flow

```
Whisper transcript
   │
   ├─ question router (backend/src/services/questionRouter.ts): obvious "current" questions, en/ta/si
   │     news · weather · today      → search (results reused ≤ 2 min)
   │     current officials, leaders  → search (results reused ≤ 10 min)
   │     contacts, hours, fees       → search (results reused ≤ WEB_SEARCH_CACHE_TTL)
   │     everything else             → Claude answers directly …
   │                                     … or replies "SEARCH: <English query>" when it cannot answer reliably
   ▼
web search service (backend/src/services/webSearch.ts)
   timeout · max results · official sites ranked first · cache · one shared search for identical questions
   ▼
Claude Code CLI answers in the visitor's language, using the results as untrusted data
   (may ask for one follow-up search; at most 2 searches per question)
   ▼
TTS in the robot's voice → the tablet that asked
```

If the search fails, Claude is told so: it says it could not check the latest information instead of guessing,
and answers from its own knowledge only when it is confident (and says it may be out of date).

## Providers (`WEB_SEARCH_PROVIDER`)

| Provider | Key | Cost (checked December 2026) | Notes |
|---|---|---|---|
| `claude` (default) | none | Uses the Claude subscription's usage limits (~$0.01 of usage per search on Haiku) | The Claude Code CLI's own WebSearch tool. The CLI may use **only** that tool (no shell, files, page fetching or MCP). Any URL the search did not really return is dropped. ~7–15 s per search. |
| `tavily` | `WEB_SEARCH_API_KEY` (from app.tavily.com) | Free plan: 1,000 credits/month, no card. Each search here is "advanced" = 2 credits (~500 searches/month). Paid from $30 / 4,000 credits. Rate limit 20 requests/min. | Faster (~1–3 s), returns page extracts and publication dates for news. |
| `off` | — | — | No search; Claude says it cannot check current information. |

Not used: Brave (no free plan since 2026, card required), Bing (API retired 2025), Google Custom Search
(closed to new customers).

To switch to Tavily, in `.env` (never commit the key):

```
WEB_SEARCH_PROVIDER=tavily
WEB_SEARCH_API_KEY=tvly-...
```

then restart with `./start.sh`.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `WEB_SEARCH_PROVIDER` | `claude` | `claude`, `tavily` or `off` |
| `WEB_SEARCH_API_KEY` | — | Tavily key (backend only; never sent to tablets) |
| `WEB_SEARCH_TIMEOUT_MS` | 45000 (claude) / 10000 (tavily) | Give up on a search after this long |
| `WEB_SEARCH_MAX_RESULTS` | 5 | Results passed to Claude (1–10) |
| `WEB_SEARCH_CACHE_TTL` | 3600 | Seconds a result is reused for stable facts (0 = never). Officials ≤ 10 min, news/weather ≤ 2 min regardless |
| `WEB_SEARCH_CLAUDE_MODEL` | `haiku` | Model for the `claude` provider's searching (answers still use `CLAUDE_MODEL`) |

## Safety

- Search results reach Claude inside `<search_results>` tags, marked as untrusted web content; tag-like text in
  results is removed so a page cannot close the block or pose as the visitor.
- The answering CLI still has **no tools**. Only the separate search step may use WebSearch.
- Claude is told not to invent names, dates or positions, to prefer recent official sources, to say when sources
  disagree or the answer could not be verified, and not to claim a search that did not happen.
- **Audit:** every search is logged in `logs/backend.log` (`"msg":"web search"`) with request ID, trigger
  (`router` or `claude`), query and the source URLs with dates. No key is ever logged.

## Measured (December 2026, laptop, Sonnet answers, `claude` provider)

| Question | Search | Time (answer step) | Result |
|---|---|---|---|
| What is artificial intelligence? | none | 2.9 s | direct answer |
| Explain photosynthesis in simple English. | none | 3.3 s | direct answer |
| Who is the current Chief Secretary of the Eastern Province? | router | 18.5 s | K. Kunanathan (ep.gov.lk + Newswire 2026-07-08) |
| Who is the current President of Sri Lanka? | router | 12.7 s | Anura Kumara Dissanayake (parliament.lk) |
| What is the latest news in Sri Lanka? | router | 22.9 s | dated items from media.gov.lk, Newswire, Ada Derana |
| Tamil: current Chief Secretary | router | 17.9 s | answered in Tamil, source named |
| Sinhala: current Prime Minister | router | 17.8 s | answered in Sinhala (pmoffice.gov.lk) |
| Current weather in Colombo | router | 24.2 s | said live conditions could not be verified; gave the latest dated forecast |
| Search outage (simulated) | failed | 2.7 s | "could not check the latest information", no name invented |

Four tablets asking at once (two searches, one direct, one unclear Sinhala recording): each got its own answer
in its robot's voice, 31–55 s from tap to answer with the queue processing one question at a time.

## Limits

- Searched answers take 13–25 s longer than direct ones with the `claude` provider (Tavily is faster).
- The router recognises common words only; for anything else Claude decides (one extra Claude call, ~3 s).
- Pages are not fetched separately: the `claude` provider's search reads pages itself; Tavily returns extracts.
- Snippets come from the search provider; Claude is told to treat them as evidence, not proof, and to say when
  an answer is unverified.
