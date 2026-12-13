# Chemistry visual lessons

When a student asks a **practical chemistry question** that one of the approved animations shows, the robot's
eyes make way for a short lesson: an animation (or a verified video) whose steps follow the spoken explanation.
When the explanation ends, the eyes come back. Everything else (general questions, plain chemistry questions,
calculations) works exactly as before. The whole module can be switched off.

(This folder is `visual_learning`, with an underscore, because it is a Python package.)

## What the student sees

```
student asks "How does electrolysis of water work?"
  → eyes think as usual (Whisper, knowledge base, Claude)
  → the lesson replaces the eyes: title, animation, "Step 2 of 6" caption, progress bar, safety note
  → each animation step starts when the robot starts saying that step
  → last step: the equations and the book pages used
  → the eyes return (or, tapping the mic at any time stops the lesson and listens)
```

Approved lessons (first set):

| Template | Shown for, e.g. | Steps | Parameters Claude may choose |
|---|---|---|---|
| `electrolysis_water` | "How does electrolysis of water work?", "What happens when electricity passes through water?" | apparatus → power on → H2 at the cathode → O2 at the anode → 2 : 1 volumes → 2H2O → 2H2 + O2 | none |
| `acid_base_titration` | "How do you do a titration?", "What happens when an acid reacts with an alkali?" | setup → add alkali → H⁺ + OH⁻ → H2O → end point → result | acid: HCl or H2SO4; indicator: phenolphthalein or methyl orange |
| `covalent_bonding` | "How is a covalent bond formed?", "How are the atoms in methane bonded?" | atoms → approach → shared pairs → bonds → molecule | molecule: H2, Cl2, HCl, H2O, NH3, CH4, O2, CO2 |

Questions that name a different variant (electrolysis of brine, ionic bonding, redox titrations, ...) get no
animation; neither do calculations or unsafe questions. "What is an atom?" is answered as before.

## How it works

```
backend ClaudeCliAnswerer ── /chem/prepare {visual: true} ──► AI service: chemistry/service.py
                                                                 classify → retrieve passages
                                                                 visual_learning.concepts: which approved concept?
                                                                 library: a verified video for it?  (none → queue Manim render)
                                                                 system prompt + "Visual lesson mode" instructions
        ◄── Claude Code CLI writes a lesson plan (JSON only) ───
        ── /chem/visual/lesson ─────────────────────────────────► lesson.py: strict schema, same steps as the template,
                                                                 parameters from the allowed lists, narration ≤ 950 chars,
                                                                 citations/formulas/equations checked like any answer
        ── /tts/synthesize {segments: [...]} ─► one WAV + X-Segment-Starts-Ms (start of each step's narration)
        ── voice:completed {audioUrl, answerText, lesson} ─► only to the asking tablet (its session room)
tablet: useAssistant plays the audio; LessonView (frontend/components/ChemistryLesson) replaces the eyes while
        the robot is SPEAKING with a lesson (the CHEMISTRY_LEARNING view), and picks the step from the audio position.
```

- **Claude never writes code.** It fills in narration for the template's fixed steps and picks parameters from
  fixed lists. Equations, labels, captions and safety notes come from `templates.py` and are tested (atoms and
  charges balance; every drawn molecule has full outer shells).
- **If the lesson is unusable** (not JSON, wrong steps, unknown parameter, too long), the robot asks Claude once
  more with the normal prompt and simply speaks the answer. If Claude decides the animation does not fit the
  question, it answers normally (`{"visual": false, ...}`) without an extra round.
- **Chemistry lessons are in English**, like all chemistry answers, and use the selected robot's voice.

### Audio synchronisation

The narration is synthesised as one file from one text part per step, with 350 ms between parts; the AI service
reports where each part starts (`narrationStartsMs`). The tablet reads the audio position a few times per
second and shows the step being spoken; the animation inside a step runs in CSS. Steps only move forward. If the
start times are missing, steps share the audio in proportion to their text length.
For a video, each step's part of the video plays when that step's narration starts and holds its last frame
while the robot is still talking; when the narration ends first, the robot waits for the video's last step (at
most 15 s). Video and audio never need the same length. If the video does not start within 3 s or fails, the
tablet switches to the animation for the same step.

### Four tablets

The video library and templates are shared on the laptop; playback is per tablet. Each lesson is sent only to the
tablet that asked (its own request and session), video URLs are signed for that session, and every tablet has
its own audio element, lesson state and interruption. A render is queued once per concept, level and template
version, never once per tablet.

## Videos (optional)

### Storage and metadata

```
chemistry/videos/<level>/<topic>/<concept>/<video_id>.mp4     e.g. school/electrochemistry/electrolysis_of_water/chem_001.mp4
chemistry/video_metadata/videos.json                         one entry per video (not in git)
```

Each entry: `video_id`, `topic`, `concept`, `level`, `template`, `template_version`, `version`, `format`,
`verified`, `status` (`queued`, `rendering`, `ready`, `failed`, `rejected`), `path` (inside the videos folder),
`sha256`, `size_bytes`, `cues` (start/end of each step in the video), `duration_ms`, `width`, `height`, `fps`,
`render_ms`, review fields. Identical files are not stored twice. Writes are atomic and locked.

### Reuse

A video is reused when the question matches the same **concept** (keywords, or meaning: the question is compared
with example phrasings using the knowledge base's embedding model; it must be clearly closest to one concept),
the same **level** and the same **template version**, and only when its status is `ready` **and** a person has
marked it **verified**. A video is used only for the parameter values it shows (the covalent video shows water,
the titration video HCl with phenolphthalein); a methane lesson uses the animation. So "How does electrolysis of
water work?", "Explain the electrolysis of water." and "What happens when electricity passes through water?" all
reuse the same verified video.

Tablets never see file paths: they get `/api/chem/video/<id>?sid&exp&sig`, signed for their session, which the
backend resolves through the library and serves only from inside `CHEMISTRY_VIDEO_DIR` (HTTP range requests
supported, so tablets can seek).

### Manim (background rendering)

Manim Community Edition renders the approved scenes in `manim_scenes/` (the same steps as the animations; text
only, no LaTeX) to MP4, **only in the background**: students always get the animation straight away.
Each render: one at a time, lowest CPU priority (`nice 19`), time limit (`CHEM_MANIM_TIMEOUT_S`, default 300 s),
854×480 at 24 fps. The output is checked (opens, decodes, has the steps) and stored **unverified**.

Manim is **not installed** by default. It needs system libraries to build `pycairo` and `manimpango`
(Ubuntu: `sudo apt install build-essential pkg-config libcairo2-dev libpango1.0-dev python3-dev`; ffmpeg is
already present) and its own environment, kept apart from the AI service:

```
uv venv chemistry/.venv-manim --python 3.12
uv pip install --python chemistry/.venv-manim/bin/python manim numpy
```

(About 25 packages, roughly 150–250 MB.) Then restart the robot. `GET http://127.0.0.1:8001/health` shows
`components.chemistry.visual.manim.available`.

Admin commands (run from the project folder):

```
ai-service/.venv/bin/python chemistry/scripts/videos.py list
ai-service/.venv/bin/python chemistry/scripts/videos.py render electrolysis_water --level school
ai-service/.venv/bin/python chemistry/scripts/videos.py approve chem_001 --reviewer "Ms Perera" --note "checked"
ai-service/.venv/bin/python chemistry/scripts/videos.py reject  chem_001 --reviewer "Ms Perera" --note "wrong label"
```

Watch every new video before approving it. To change a template's picture, edit the template and its scene and
increase its `version`: older videos then stop being reused.

## Switches

| Setting (.env) | Default | Off means |
|---|---|---|
| `CHEMISTRY_VISUAL_ENABLED` | `true` | No lessons at all; chemistry answers are spoken exactly as before (backend and AI service both read it) |
| `CHEMISTRY_MANIM_ENABLED` | `true` | No background renders; animations unaffected |
| `CHEMISTRY_VIDEO_CACHE_ENABLED` | `true` | Videos are never reused; animations only |
| `CHEMISTRY_3D_ENABLED` | `false` | Reserved: interactive 3D models are not implemented |
| `CHEMISTRY_VIDEO_DIR` | `../chemistry/videos` | Where the backend may stream videos from |
| `CHEM_CONCEPT_MIN_SCORE` | `0.90` | Meaning-match threshold (raise if lessons appear for unrelated questions) |

## Tests

```
ai-service/.venv/bin/python -m pytest chemistry/tests/test_visual_learning.py   # templates, concepts, lessons, library, renders
cd ai-service && .venv/bin/python -m pytest tests/test_tts.py                 # narration parts in one file
cd backend && npx vitest run tests/visual.test.ts                             # lesson path, fallbacks, video URLs
cd frontend && npx vitest run tests/lesson.test.ts                            # step timing, state, molecule electrons
node scripts/visual-check.mjs                                                 # live: 4 headless tablets, whole stack
```

The render tests use a stand-in renderer (a script that writes a real MP4 with PyAV): they test queueing, time
limits, failures, checking and storage, not the Manim scenes themselves.

## Measured on this laptop (2026-12-13, `scripts/visual-check.mjs`)

| Step | Time |
|---|---|
| Concept match (keyword / meaning / no match) | 0.01 ms / 9 ms / 6 ms |
| Video library lookup (30 entries) | 0.2 ms |
| Lesson check (`/chem/visual/lesson`) | 6–21 ms |
| Claude lesson plan (one round, JSON) | 4.6–5.2 s (9.4 s once, with four tablets at once) |
| TTS with step timings (6 parts) | 3.1–4.7 s |
| Animation on screen after the audio starts | under 25 ms (mount 1–21 ms) |
| One tablet: recording stopped → lesson on screen | 13.2–13.4 s |
| Four tablets at once: recording stopped → lesson on screen | 41–60 s (requests wait in the queue) |
| Interruption: mic tap → lesson gone, listening | 197 ms |
| Manim render | not measured (Manim not installed) |
| Video loading | not measured (no verified video yet) |

The lesson adds no measurable delay over a spoken chemistry answer; the wait is Whisper, Claude and TTS.

## Troubleshooting

- **No lesson for a practical question.** Check the server log line `chemistry answer`: `visual` is `null` when no
  concept matched (see `concepts.py` for the wording it knows), `declined` when Claude judged the animation
  unsuitable, `rejected` with a reason when the lesson plan was unusable. Speech recognition errors ("titration"
  heard as "tag creation") also prevent a match.
- **Lesson steps run ahead or behind the voice.** The log line `visual lesson sent` shows `stepTimings: false` when
  TTS did not return step times; the steps are then estimated from text length.
- **A video never appears.** It must be `ready` and `verified` (`videos.py list`), for the same template version
  and level, and the lesson's parameters must match the video's. `CHEMISTRY_VIDEO_CACHE_ENABLED` must be on.
- **Renders fail.** `videos.py list` shows the error; `health` shows why Manim is unavailable.
- **Switch everything off.** `CHEMISTRY_VISUAL_ENABLED=false` in `.env`, then restart the robot.
