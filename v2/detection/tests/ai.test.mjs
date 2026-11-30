// AI rep grader (frontend/detection/ai-grade.js + ai-model.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { AI_MODEL } from "../../frontend/detection/ai-model.js";
import { deviation, gradeOf, aiScoreRep, aiScoreSession, repCurve, reasonFor, AI_TIPS } from "../../frontend/detection/ai-grade.js";
import { FIX_TEXT } from "../../frontend/detection/score.js";
import { EXERCISES, ORDER } from "../../frontend/detection/exercises.js";
import { CASES, run } from "./run_all.mjs";

const expected = JSON.parse(fs.readFileSync(new URL("../ai/expected_scores.json", import.meta.url), "utf8"));
const report = JSON.parse(fs.readFileSync(new URL("../ai/report.json", import.meta.url), "utf8"));

test("all 10 exercises have a trained model", () => {
  for (const ex of ORDER) assert.ok(AI_MODEL.exercises[ex]?.reps >= 8, ex);
});

test("the browser grader gives the same score as the Python trainer on every recorded rep", () => {
  let n = 0;
  for (const [ex, reps] of Object.entries(expected)) for (const r of reps) {
    const d = deviation(ex, r.measures, r.curve);
    assert.ok(Math.abs(d.score - r.score) < 2e-3, `${ex} rep ${r.rep}: js ${d.score} vs python ${r.score}`);
    assert.equal(gradeOf(d.score), r.grade);
    n++;
  }
  assert.equal(n, 140);
});

test("PT-approved reps: nearly all grade 5, none below 4 (figures match the report)", () => {
  const o = report.overall;
  assert.equal(o.approved_reps, 136);
  assert.ok(o.approved_held_out_grade_5 >= 130);
  assert.equal(o.approved_held_out_grade_3_or_less, 0);
});

test("the two trunk-lean reps the PT marked wrong grade below 5, for the right reason", () => {
  const wrong = expected.standing_knee_bend.filter((r) => [11, 12].includes(r.rep));
  for (const r of wrong) {
    const d = deviation("standing_knee_bend", r.measures, r.curve);
    assert.ok(gradeOf(d.score) < 5, `rep ${r.rep} graded ${gradeOf(d.score)}`);
    const worst = d.z.slice().sort((a, b) => Math.abs(b.z) - Math.abs(a.z))[0];
    assert.equal(reasonFor(worst.name, worst.z), "trunk_leans");
  }
});

test("known limit: the two mild 'too high' abduction reps are NOT caught (kept as a test so the README stays honest)", () => {
  const wrong = report.exercises.side_lying_abduction.wrong_reps;
  assert.equal(wrong.length, 2);
  assert.ok(wrong.every((w) => w.grade === 5));
});

const typical = (ex) => { const reps = expected[ex].filter((r) => r.grade === 5); return reps[Math.floor(reps.length / 2)]; };

test("only the harmful direction counts: further and slower than the PT reps is still a 5", () => {
  const r = typical("heel_slide");
  const more = { ...r.measures, excursion: r.measures.excursion * 1.3, duration_s: r.measures.duration_s * 2, rise_s: r.measures.rise_s * 2, return_s: r.measures.return_s * 2 };
  assert.equal(gradeOf(deviation("heel_slide", more, r.curve).score), 5);
});

test("much less movement, a rushed rep and a form fault each lower the grade and name the reason", () => {
  const r = typical("heel_slide"), ex = "heel_slide";
  const cases = [
    [{ excursion: r.measures.excursion * 0.4, knee_bend: (r.measures.knee_bend ?? 0) * 0.4 }, "less_movement"],
    [{ duration_s: 0.8, rise_s: 0.2, return_s: 0.2 }, "much_quicker"],
    [{ hip_lift: 0.6 }, "hip_lifts"],
  ];
  for (const [over, reason] of cases) {
    const m = { ...r.measures, ...over };
    const d = deviation(ex, m, r.curve), g = gradeOf(d.score);
    const worst = d.z.slice().sort((a, b) => Math.abs(b.z) - Math.abs(a.z))[0];
    assert.ok(g < 5, `${reason}: graded ${g}`);
    assert.equal(reasonFor(worst.name, worst.z), reason);
  }
});

test("where going too far is an error (leg raise), lifting far higher lowers the grade", () => {
  const r = typical("straight_leg_raise");
  const d = deviation("straight_leg_raise", { ...r.measures, excursion: r.measures.excursion * 2, lift: (r.measures.lift ?? r.measures.excursion) * 2 }, r.curve);
  assert.ok(gradeOf(d.score) < 5);
});

test("a jerky, stop-start curve is scored as unlike the approved reps", () => {
  const r = typical("sitting_knee_bend");
  const jerky = r.curve.map((v, i) => (i % 20 < 10 ? r.curve[0] : r.curve[50]));
  const d = deviation("sitting_knee_bend", r.measures, jerky);
  assert.ok(gradeOf(d.score) < 5);
  const worst = d.z.slice().sort((a, b) => Math.abs(b.z) - Math.abs(a.z))[0];
  assert.equal(reasonFor(worst.name, worst.z), "unlike_reference");
});

test("every reason the grader can give has words for the patient", () => {
  for (const m of Object.values(AI_MODEL.exercises)) for (const name of m.names) for (const z of [-3, 3]) {
    const id = reasonFor(name, z);
    assert.ok(FIX_TEXT[id] ?? AI_TIPS[id], `${name} ${z} -> ${id}`);
  }
});

test("end to end: reps from the engine get a 1-5 grade for every exercise and view (synthetic bodies)", () => {
  for (const ex of ORDER) for (const view of Object.keys(CASES[ex])) {
    const result = run(ex, view, null);
    assert.ok(result.reps.length >= 3, `${ex}/${view}`);
    const curve = repCurve(result.reps[0], result.signal.key);
    assert.equal(curve.length, 101);
    assert.ok(curve.every(Number.isFinite));
    const s = aiScoreSession(result, ex);
    assert.equal(s.reps.length, result.reps.length);
    for (const r of s.reps) assert.ok(Number.isInteger(r.score) && r.score >= 1 && r.score <= 5 && Number.isFinite(r.deviation), `${ex}/${view} ${JSON.stringify(r)}`);
    assert.ok(s.score >= 1 && s.score <= 5);
  }
});

test("an exercise without a model returns no AI score (the app then falls back to the rules)", () => {
  assert.equal(aiScoreRep({ n: 1, rows: [] }, "not_an_exercise", { key: "knee" }).score, null);
});
