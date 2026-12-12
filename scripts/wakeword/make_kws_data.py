"""Builds the wake-word test set (16 kHz mono 16-bit WAV + manifest.json).
Synthetic speech from the project's Piper voices; real speech from storage/eval. Usage: python make_kws_data.py <out>"""
import io, json, subprocess, sys, wave, random
from pathlib import Path
import numpy as np
from piper_tts import PiperVoice, SynthesisConfig

ROOT = Path(__file__).resolve().parent
PROJ = Path.home() / "ai-robot-eye-assistant"
OUT = Path(sys.argv[1]); (OUT / "pos").mkdir(parents=True, exist_ok=True); (OUT / "neg").mkdir(parents=True, exist_ok=True)
SR = 16000
rng = np.random.default_rng(7)
voices = {l: PiperVoice.load(str(PROJ / f"models/piper/{n}.onnx")) for l, n in
          (("en", "en_US-joe-medium"), ("ta", "ta_IN-google-medium"), ("si", "si_LK-google-medium"))}

def ffmpeg_16k(raw: bytes, extra: str = "") -> np.ndarray:
    af = (extra + "," if extra else "") + "aresample=16000"
    p = subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-af", af, "-ac", "1", "-f", "s16le", "pipe:1"],
                       input=raw, capture_output=True, check=True)
    return np.frombuffer(p.stdout, np.int16).astype(np.float32) / 32768

def synth(lang, text, ls=1.0, ns=0.667, nw=0.8, pitch=1.0) -> np.ndarray:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        voices[lang].synthesize_wav(text, w, syn_config=SynthesisConfig(length_scale=ls, noise_scale=ns, noise_w_scale=nw))
    rate = voices[lang].config.sample_rate
    extra = f"asetrate={int(rate * pitch)},atempo={1 / pitch:.4f}" if pitch != 1.0 else ""
    return trim(ffmpeg_16k(buf.getvalue(), extra))

def trim(x, thr=0.01):
    idx = np.where(np.abs(x) > thr)[0]
    return x[max(0, idx[0] - 800): idx[-1] + 800] if len(idx) else x

def silence(s): return np.zeros(int(SR * s), np.float32)

def save(path, x):
    x = np.clip(x, -1, 1)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((x * 32767).astype(np.int16).tobytes())

def snr_mix(x, noise, snr_db):
    noise = np.resize(noise, len(x))
    px, pn = np.mean(x ** 2) + 1e-12, np.mean(noise ** 2) + 1e-12
    return x + noise * np.sqrt(px / (pn * 10 ** (snr_db / 10)))

# Real human speech (negatives and background babble)
real = []
for it in json.load(open(PROJ / "storage/eval/manifest.json")):
    raw = (PROJ / "storage/eval" / it["file"]).read_bytes()
    real.append((it["lang"], ffmpeg_16k(raw)))
babble = np.concatenate([r for _, r in real[:6]])

manifest = {"pos": [], "neg": []}

# ── Positives ──
wake = {"en": ["Hey Robot.", "Hey robot!"], "ta": ["ஹே ரோபோ.", "ஹே ரோபோட்."], "si": ["හේ රොබෝ.", "හේ රොබෝට්."]}
follow = {"en": ["What is the time now?", "Tell me about the moon."], "ta": ["இப்போது நேரம் என்ன?"], "si": ["දැන් වෙලාව කීයද?"]}
n = 0
for lang in ("en", "ta", "si"):
    for text in wake[lang]:
        for ls in (0.8, 0.95, 1.1, 1.3):
            for ns, nw in ((0.4, 0.5), (0.667, 0.8), (0.9, 1.0)):
                for pitch in ((0.88, 1.0, 1.12) if lang == "en" else (1.0, 1.1)):
                    phrase = synth(lang, text, ls, ns, nw, pitch)
                    lead = rng.uniform(0.5, 1.5)
                    tail = synth(lang, random.Random(n).choice(follow[lang]), ls) if n % 2 == 0 else np.zeros(0, np.float32)
                    clip = np.concatenate([silence(lead), phrase, silence(0.25), tail, silence(1.0)])
                    end = lead + len(phrase) / SR
                    for cond in ("clean", "white15", "babble10"):
                        x = clip.copy()
                        if cond == "white15": x = snr_mix(x, rng.normal(0, 1, len(x)).astype(np.float32), 15)
                        if cond == "babble10": x = snr_mix(x, babble[int(rng.integers(0, len(babble) - len(x))):], 10)
                        name = f"pos/{lang}_{n:03d}_{cond}.wav"; save(OUT / name, x)
                        manifest["pos"].append({"file": name, "lang": lang, "cond": cond, "text": text, "endS": round(end, 3), "lengthScale": ls, "pitch": pitch})
                    n += 1
print("positives:", len(manifest["pos"]), flush=True)

# ── Negatives: sound-alikes ──
alike = {"en": ["Hey Robert.", "Hey Rob.", "Hey bot.", "Hey Ruby.", "A robot.", "The robot.", "Robot.", "Hey brother.",
                "Hey everybody.", "Rowboat.", "Hey Roberto.", "Hi Bob.", "Hey Rebecca.", "Hay bale.", "Okay, Rob, bye.", "Hey, hold it."],
         "ta": ["ஹே ராபர்ட்.", "ரோபோ.", "ஹே ராஜா.", "ஏய் போ."], "si": ["රොබෝ.", "හේ රොබට්.", "හේ බෝ."]}
for lang, texts in alike.items():
    for i, text in enumerate(texts):
        for ls in (0.9, 1.2):
            x = np.concatenate([silence(0.7), synth(lang, text, ls), silence(1.0)])
            name = f"neg/alike_{lang}_{i:02d}_{ls}.wav"; save(OUT / name, x)
            manifest["neg"].append({"file": name, "kind": "sound-alike", "lang": lang, "text": text, "durationS": round(len(x) / SR, 2)})

# ── Negatives: long continuous speech (mentions robots, as conversations with this assistant will) ──
para = {
 "en": ["Robots are used in many factories today. A robot arm can weld, paint and pack boxes all day without getting tired. Engineers program each robot carefully so that it works safely next to people.",
        "My brother Robert visited us last weekend. We went to the beach, ate fried fish and watched the boats. In the evening we played cards and talked about our school days until midnight.",
        "Artificial intelligence helps doctors read scans, helps farmers predict rain and helps students practise languages. However, it can also make mistakes, so people must check its answers carefully.",
        "Hello everyone, welcome to today's science class. We will learn how plants make food from sunlight, water and air. Please open your books to chapter four and look at the first diagram.",
        "The weather today will be hot and humid, with a chance of thunderstorms in the afternoon. Carry an umbrella and drink plenty of water. Tomorrow should be cooler with a light breeze from the sea.",
        "Hey, can you pass me the salt? Thanks. This curry is delicious, who cooked it? Grandmother made it with fresh coconut milk and curry leaves from the garden behind the house."],
 "ta": ["ரோபோக்கள் இன்று பல தொழிற்சாலைகளில் பயன்படுத்தப்படுகின்றன. அவை சோர்வடையாமல் நாள் முழுவதும் வேலை செய்கின்றன. பொறியாளர்கள் அவற்றை கவனமாக நிரல்படுத்துகிறார்கள்.",
        "நேற்று நாங்கள் கடற்கரைக்குச் சென்றோம். அங்கே மீன் வறுவல் சாப்பிட்டு, படகுகளைப் பார்த்தோம். மாலையில் வீட்டுக்குத் திரும்பி பழைய கதைகளைப் பேசினோம்.",
        "இன்று வானிலை வெப்பமாக இருக்கும். மதியம் இடியுடன் மழை பெய்யக்கூடும். குடையை எடுத்துச் செல்லுங்கள், நிறைய தண்ணீர் குடியுங்கள்.",
        "வணக்கம் மாணவர்களே, இன்று தாவரங்கள் சூரிய ஒளியிலிருந்து உணவு தயாரிக்கும் முறையைப் படிப்போம். உங்கள் புத்தகத்தின் நான்காம் அத்தியாயத்தைத் திறங்கள்."],
 "si": ["රොබෝවරු අද බොහෝ කර්මාන්ත ශාලාවල භාවිතා වෙනවා. ඔවුන් වෙහෙසට පත් නොවී දවස පුරා වැඩ කරනවා. ඉංජිනේරුවන් ඔවුන්ව ප්‍රවේශමෙන් වැඩසටහන්ගත කරනවා.",
        "ඊයේ අපි මුහුදු වෙරළට ගියා. එහිදී අපි මාළු කෑවා, බෝට්ටු බැලුවා. සවස අපි ගෙදර ඇවිත් පරණ කතා කතා කළා.",
        "අද කාලගුණය උණුසුම් වේවි. දහවල් ගිගුරුම් සහිත වැසි ඇති විය හැකියි. කුඩයක් රැගෙන යන්න, වතුර ගොඩක් බොන්න.",
        "ආයුබෝවන් සිසුනි, අද අපි ශාක හිරු එළියෙන් ආහාර සාදන ආකාරය ඉගෙන ගනිමු. ඔබේ පොතේ හතරවන පරිච්ඡේදය විවෘත කරන්න."]}
k = 0
for lang, ps in para.items():
    for variant, (ls, pitch) in enumerate(((1.0, 1.0), (1.15, 0.9), (0.9, 1.1)) if lang == "en" else ((1.0, 1.0), (1.15, 1.08))):
        x = np.concatenate([np.concatenate([synth(lang, p, ls, pitch=pitch), silence(0.6)]) for p in ps])
        name = f"neg/speech_{lang}_{variant}.wav"; save(OUT / name, x)
        manifest["neg"].append({"file": name, "kind": "continuous speech (synthetic)", "lang": lang, "durationS": round(len(x) / SR, 2)})

# ── Negatives: real human speech (the 36 evaluation recordings) ──
for i, (lang, x) in enumerate(real):
    name = f"neg/real_{lang}_{i:02d}.wav"; save(OUT / name, np.concatenate([x, silence(0.5)]))
    manifest["neg"].append({"file": name, "kind": "real human speech", "lang": lang, "durationS": round(len(x) / SR, 2)})

json.dump(manifest, open(OUT / "manifest.json", "w"), ensure_ascii=False, indent=1)
neg_min = sum(m["durationS"] for m in manifest["neg"]) / 60
print(f"positives {len(manifest['pos'])}, negatives {len(manifest['neg'])} files = {neg_min:.1f} minutes")
