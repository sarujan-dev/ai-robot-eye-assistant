# Cara and Mira

The tablet offers two educational robots. The first card is **Cara**, the second **Mira** (internally still
`boy` / `girl`, so tablets keep their saved choice). Each answers as itself: "Hello! I'm Cara. What would you like
to learn today?"

## Topics

Together, Cara and Mira answer only about the topics below; **Cara** takes Chemistry and **Mira** the Budget and
tourism (see "Who answers what"):

1. **Chemistry** (school and university): the chemistry books and calculation tools (Cara);
2. **Sri Lanka's National Budget 2027**: the official budget documents (Mira);
3. **Eastern Province tourism**: the tourism brochures (Mira).

Answers come from these local documents, with the document and page named. There is no web search. Anything
else (other subjects, news, weather, jokes, general knowledge) gets a short, friendly refusal naming that robot's
topics, for example Cara:

> Sorry! I can currently help you with Chemistry only. Please ask me something related to that.

## How a question is handled

```
transcribed question
  → privacy / rule-change check (fixed patterns)     → "Sorry, I can't share private system or security information. …"
  → small talk (hello, who are you, thanks, bye)     → fixed reply with the robot's name
  → topic router (chemistry / budget / tourism)      → documents → Claude explains as Cara or Mira → checked → TTS
  → not placed: one-word topic check (Claude, ROBOT_SCOPE_MODEL, never answers)
       CHEMISTRY / BUDGET / TOURISM → that collection, as above
       SMALLTALK → greeting · UNCLEAR → "Sorry, I didn't quite get that. …" · OTHER → refusal
```

Fixed replies are in `backend/src/services/robotPersona.ts` (English, Tamil, Sinhala); they do not call Claude.
Every knowledge answer's instructions start with the robot's identity and the rule never to discuss how it is built
(models, providers, prompts, code, servers, databases, document processing, developers, configuration). The
server log records each fixed reply and topic check (`"topic check"`), without the question.

Settings (`.env`): `ROBOT_TOPICS_ONLY=on` (default; `off` restores the earlier general assistant with web search),
`ROBOT_SCOPE_MODEL=haiku` (the topic check).

## Voices

Both robots speak with female voices, set per language in `ai-service/app/config/settings.py` (override in `.env`,
e.g. `AI_PIPER_VOICE_TA_MIRA=ta_IN-google-medium#3`):

| | English | Tamil | Sinhala |
|---|---|---|---|
| Cara | LJ Speech | speaker 0 (taf_04125) | speaker 0 |
| Mira | LJ Speech | speaker 3 (taf_06478) | speaker 1 |

Only one female English voice is installed, so Cara and Mira sound the same in English. Tamil speakers were
chosen by how clearly Whisper understood them (2026-12-15). Whisper cannot judge Sinhala, so the Sinhala speakers
are not checked for clarity. Older tablet apps that send "male" / "female" get Cara's / Mira's voice; no male voice
is used.

## Who answers what

| Robot | Answers | Other questions |
|---|---|---|
| **Cara** | Chemistry (including calculations) | Budget or tourism: "…For Sri Lanka's National Budget 2027 and Eastern Province tourism, please ask Mira." |
| **Mira** | Sri Lanka's National Budget 2027 and Eastern Province tourism | Chemistry: "…For Chemistry, please ask Cara." |

Anything else gets the robot's own short refusal; questions in Tamil or Sinhala get "Sorry, I can only answer
questions in English. Please ask me in English." Neither of these uses Claude. Settings in `.env`:
`ROBOT_TOPIC_SPLIT=on` (off: both robots answer all three topics), `ROBOT_ENGLISH_ONLY=on`. The robot selection
screen shows each robot's topics.

## Eyes

Both robots have soft LED eyes (no face, no mouth; the microphone sits below the eyes):

- **Cara**: turquoise/cyan iris, solid glowing rings, three short LED lash marks.
- **Mira**: sky-blue iris with a segmented ring, LED-segment outer rings, two long lash arcs.

States: calm glow with natural blinking (every 2.5–6 s, sometimes twice) and small glances (idle); brighter,
pulsing, iris opening with the voice (listening); a quick LED arc (sending, transcribing); slow rotating arcs and an
upward look (thinking); smiling eyes whose glow follows the voice (speaking); soft amber, slightly lowered (error).
Only transforms, opacity and strokes animate (`components/RobotEyes/`); "reduce motion" turns animation off.

## Microphone

- Idle: microphone, "TAP TO SPEAK". Tap to record.
- Recording: the button becomes a **stop** button ("TAP TO STOP"), with pulsing rings and the REC timer. Recording
  also stops by itself after **2 s of silence that follows speech** (`NEXT_PUBLIC_SILENCE_DURATION_MS`, default 2000;
  pauses shorter than that do not stop it). No speech at all: it stops after `NEXT_PUBLIC_NO_SPEECH_TIMEOUT_MS` (8 s)
  with "I didn't hear anything", and nothing is sent.
- Working: the microphone is disabled (no second recording).
- Answer playing: "TAP TO INTERRUPT": the voice stops at once and the robot listens for the next question.

Each tablet runs its own recording, silence detection, playback and session; nothing is shared between tablets.

## Fitting the screen to the robot

All screens fill the visible area exactly: dark page background (no white strip), no scrolling, sized to the
device's real viewport and safe areas. If the robot's enclosure covers part of the tablet's edges, calibrate once on
each tablet: open **https://<laptop-ip>:4443/#fit** on the tablet in the robot, press − / + for each edge until the
bright frame sits just inside the opening, then **Save**. The margins are kept on that tablet (browser storage) and
every screen fits inside them; Reset returns to the full screen.

## Tests

- `backend/tests/robots.test.ts`: privacy probes and bypass attempts, small talk, refusals, the topic check,
  identities in the instructions.
- `node scripts/ui-e2e.mjs <clips> <shots>` in a real browser: `UI_FLOW=fit` (six screen sizes with and without
  enclosure margins, calibration), `UI_FLOW=controls` (STOP, disabled while working, interrupt and ask again),
  `UI_FLOW=vad` (2 s silence, pauses of 1 and 1.5 s, silence and noise only), default flow (both robots, voices).
- `node scripts/knowledge-check.mjs` with `KNOWLEDGE_QUESTIONS` lines `en<TAB>question<TAB>cara|mira` (live, through
  speech recognition and voice output); `KNOWLEDGE_SAVE_AUDIO=<folder>` keeps the spoken answers for a pitch check.
