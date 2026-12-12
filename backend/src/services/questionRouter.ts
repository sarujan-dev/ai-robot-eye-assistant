/**
 * Lightweight question routing: decides whether a question clearly needs fresh information from the web
 * before Claude answers. It only catches the obvious cases (in English, Tamil and Sinhala); for everything
 * else Claude answers directly and may itself ask for a search ("SEARCH: <query>") when it is not sure.
 *
 * Kinds (they also set how long a search result may be reused):
 * - news:    news, weather, today's events, prices, scores: changes by the hour
 * - current: who holds an office now, current leaders and officials
 * - factual: specific changeable facts: contact details, addresses, opening hours, schedules
 * - general: everything else (no search up front)
 */
export type QuestionKind = "news" | "current" | "factual" | "general";

// Tamil and Sinhala add suffixes to words (அமைச்சரின், ජනාධිපතිවරයා), so most words match as a word start.
// Short words must stand alone, or "අද" (today) would match inside "අදහස" (idea).
const L = "[\\p{L}\\p{M}\\u200d]";
const starts = (...w: string[]) => new RegExp(`(?<!${L})(${w.join("|")})`, "u");
const words = (...w: string[]) => new RegExp(`(?<!${L})(${w.join("|")})(?!${L})`, "u");

const NEWS: RegExp[] = [
  /\b(news|headlines?|breaking|latest|weather|forecast|temperature (in|at|today|now)|raining|today'?s|tonight|yesterday|tomorrow|this (week|month)|match score|scores? (of|in) the|exchange rate|price of|stock price|fuel price|gold price)\b/i,
  starts("செய்தி", "வானிலை", "இன்று", "இன்றைய", "நேற்று", "நாளை", "மழை", "விலை", "சமீபத்திய"),
  starts("පුවත්", "ප්‍රවෘත්ති", "කාලගුණ", "නවතම"),
  words("අද", "අදට", "ඊයේ", "හෙට", "වැසි", "මිල", "මිලක්"),
];

const CURRENT: RegExp[] = [
  /\b(current(ly)?|right now|nowadays|incumbent|new(ly)? appointed|appointed|election|elected)\b/i,
  /\bwho (is|are|was) (the )?(\w+ )?(president|prime minister|minister|secretary|chief|governor|mayor|chairman|chairperson|director|ceo|head|leader|commissioner|speaker|chief justice|principal|vice chancellor|ambassador|captain|coach|ag|igp)\b/i,
  starts("தற்போதைய", "தற்போது", "இப்போது", "ஜனாதிபதி", "பிரதமர்", "அமைச்சர்", "செயலாளர்", "ஆளுநர்", "முதலமைச்சர்", "தலைவர்", "பணிப்பாளர்", "தேர்தல்", "நியமிக்கப்பட்ட"),
  starts("වර්තමාන", "දැනට", "ජනාධිපති", "අගමැති", "ඇමති", "අමාත්‍ය", "ලේකම්", "ආණ්ඩුකාර", "සභාපති", "අධ්‍යක්ෂ", "මැතිවරණ", "පත් කළ"),
  words("දැන්"),
];

const FACTUAL: RegExp[] = [
  /\b(phone number|telephone|contact (details|number)|email address|address of|opening hours|open on|office hours|website of|fees?|schedule|timetable|deadline|when (is|will) the next)\b/i,
  starts("தொலைபேசி", "தொடர்பு எண்", "முகவரி", "திறந்திருக்கும்", "கட்டணம்"),
  starts("දුරකථන", "ලිපිනය", "විවෘත", "ගාස්තු"),
];

export function classifyQuestion(question: string): QuestionKind {
  const q = question.normalize("NFC");
  if (NEWS.some((r) => r.test(q))) return "news";
  if (CURRENT.some((r) => r.test(q))) return "current";
  if (FACTUAL.some((r) => r.test(q))) return "factual";
  return "general";
}
