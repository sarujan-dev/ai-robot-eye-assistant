#!/usr/bin/env node
// Stand-in for the `claude` CLI in tests. Records how it was started into its working folder (last-call.json,
// and every call in calls.jsonl), then behaves according to a MODE marker in the prompt it receives on stdin.
import { appendFileSync, writeFileSync } from "node:fs";
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  const args = process.argv.slice(2);
  const call = { args, env: process.env, cwd: process.cwd(), stdin: input };
  writeFileSync("last-call.json", JSON.stringify(call));
  appendFileSync("calls.jsonl", JSON.stringify({ args, stdin: input }) + "\n");
  const system = args[args.indexOf("--system-prompt") + 1] ?? "";
  const mode = /MODE:(\w+)/.exec(input)?.[1] ?? "ok";
  const out = (o) => process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 1, ...o }));

  // Web search provider mode (stream-json): one WebSearch tool result, then the JSON report.
  if (args.includes("WebSearch")) {
    const line = (o) => process.stdout.write(JSON.stringify(o) + "\n");
    line({ type: "system", subtype: "init" });
    line({
      type: "user",
      message: { content: [{ type: "tool_result", content: "Web search results ..." }] },
      tool_use_result: {
        query: "q",
        results: [
          { tool_use_id: "x", content: [{ title: "Eastern Province", url: "https://ep.gov.lk/" }, { title: "News", url: "https://www.newswire.lk/2026/07/08/chief-secretary/" }] },
          "The search found that K. Kunanathan is Chief Secretary.\n\nREMINDER: You MUST include the sources",
        ],
      },
    });
    const report =
      mode === "badjson"
        ? "I could not format that."
        : JSON.stringify({
            results: [
              { url: "https://www.newswire.lk/2026/07/08/chief-secretary/", title: "New Chief Secretary", snippet: "K. Kunanathan appointed Chief Secretary of the Eastern Province.", published: "2026-07-08" },
              { url: "https://ep.gov.lk", title: "EP", snippet: "Chief Secretary: Mr. K. Kunanathan", published: "null" },
              { url: "https://invented.example.com/fake", title: "Invented", snippet: "made up", published: "2026-01-01" },
            ],
          });
    line({ type: "result", subtype: "success", is_error: false, result: report });
    return;
  }

  // Topic check (Cara/Mira): one word, chosen in tests with a SCOPE:<LABEL> marker in the question.
  if (system.includes("You classify one question")) return void out({ result: /SCOPE:(\w+)/.exec(input)?.[1] ?? "OTHER" });
  if (mode === "slow") return void setTimeout(() => out({ result: "late" }), 10_000);
  if (mode === "error") return void out({ subtype: "error_during_execution", is_error: true });
  if (mode === "garbage") return void process.stdout.write("not json");
  if (mode === "crash") { process.stderr.write("boom"); process.exit(3); }
  if (mode === "markdown") return void out({ result: "## Answer\n- **Colombo** is the *commercial* capital.\n- See [docs](http://x)." });
  // Visual lesson mode: a JSON lesson plan with the template's step ids (or a broken / declining reply).
  if (input.includes("<chemistry_sources>") && system.includes("Visual lesson mode")) {
    if (mode === "lessonbad") return void out({ result: "Electrolysis splits water into hydrogen and oxygen." });
    if (mode === "lessondecline") return void out({ result: JSON.stringify({ visual: false, answer: "Brine gives chlorine at the anode [1]." }) });
    const steps = [...system.split("Parameters")[0].matchAll(/^\s+- "(\w+)": /gm)].map((m) => m[1]);
    return void out({ result: JSON.stringify({ visual: true, title: "Splitting water", objective: "See how water splits.", steps: steps.map((id) => ({ id, narration: `Now the ${id} step [1].` })) }) });
  }
  // Tourism/budget answers: "budgetbad" first gives a figure that is not in the passages.
  if (input.includes("<knowledge_sources>")) {
    if (input.includes("Your previous answer contained figures") || (mode !== "budgetbad" && /budget/i.test(input))) return void out({ result: "The 2027 deficit is estimated at 4.5 percent of GDP [1]." });
    if (mode === "budgetbad") return void out({ result: "The 2027 deficit is estimated at 4.5 percent of GDP [1]. Education gets Rs. 980 billion [1]." });
    return void out({ result: "Pasikudah has calm waters and golden sands [1]." });
  }
  // Chemistry answers: ask for a calculation or a re-search when allowed, answer from the sources otherwise.
  if (input.includes("<chemistry_sources>")) {
    if (mode === "chemloop") return void out({ result: 'CALC: {"tool": "molar_mass", "args": {"formula": "H2O"}}' });
    if (mode === "chemcalc" && system.includes("CALC:") && !input.includes("<calculation>")) return void out({ result: 'CALC: {"tool": "moles_from_mass", "args": {"formula": "H2O", "mass": 36}}' });
    if (mode === "chemlookup" && system.includes("LOOKUP:")) return void out({ result: "LOOKUP: definition of an atom" });
    if (input.includes("<calculation>")) return void out({ result: "36 grams of water is 2.0 moles of water [1]." });
    const history = /history of ([\w-]+)/.exec(input)?.[1] ?? "none";
    return void out({ result: `An atom is the smallest particle of an element [1]. History: ${history}. Invented [9].` });
  }
  // Search-aware answers: ask for a search when allowed, answer from results when given.
  if (input.includes("<search_results>")) {
    if (mode === "searchagain" && system.includes("different short English query")) return void out({ result: "SEARCH: second query" });
    const n = (input.match(/^\[\d+\]/gm) ?? []).length;
    return void out({ result: `According to the results (${n} sources), the answer is verified.` });
  }
  if (system.includes("search failed")) return void out({ result: "I could not check the latest information right now." });
  if ((mode === "needsearch" || mode === "searchagain") && system.includes("SEARCH: <short English web search query>")) return void out({ result: "SEARCH: chief secretary eastern province sri lanka" });
  out({ result: "Sri Jayawardenepura Kotte is the capital." });
});
