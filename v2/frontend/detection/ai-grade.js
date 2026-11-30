// AI rep grader: scores a rep 1-5 with a model TRAINED on PT-approved reps (ai-model.js),
// in place of the hand-written deduction rules in score.js (scoreRep5).
//
// The model is one-class: it has learned what an approved rep looks like for each exercise
// (the shape of the whole movement curve, how far, how long, and the form measures) and the
// score says how far this rep is from that. Pure functions; tested in detection/tests/ai.test.mjs.
//
// Read detection/ai/README.md before trusting a grade: the training data is 136 approved reps
// from two people, and for most exercises one.
import { AI_MODEL } from "./ai-model.js";

export const GRADE_LIMITS = AI_MODEL.grade_limits;        // deviation score -> 5,4,3,2,1
const N_CURVE = 101;

/** The rep's main signal resampled to 101 points over the rep (same as tools/export_reference.mjs). */
export function repCurve(rep, signalKey) {
  const seg = (rep.rows ?? []).filter((y) => Number.isFinite(y[signalKey]) && Number.isFinite(y.t));
  if (seg.length < 2) return null;
  const t0 = seg[0].t, t1 = seg[seg.length - 1].t;
  return Array.from({ length: N_CURVE }, (_, i) => {
    const tt = t0 + ((t1 - t0) * i) / (N_CURVE - 1);
    const j = seg.findIndex((y) => y.t >= tt);
    if (j <= 0) return seg[j < 0 ? seg.length - 1 : 0][signalKey];
    const a = seg[j - 1], b = seg[j];
    return a[signalKey] + ((b[signalKey] - a[signalKey]) * (tt - a.t)) / (b.t - a.t || 1);
  });
}

/** Shape only: starts at 0, largest swing = 1. How far the rep went is a separate feature. */
function shape(curve) {
  const c = curve.map((v) => v - curve[0]);
  const span = Math.max(...c.map(Math.abs)) || 1;
  return c.map((v) => v / span);
}

/**
 * Deviation of one rep from the approved reps.
 * @param measures {duration_s, rise_s, excursion, ...} the per-rep numbers from the engine
 * @param curve    101-point curve of the main signal (repCurve), or null
 * @returns {score, z: [{name, z}]} or null when the exercise has no model
 */
export function deviation(exId, measures, curve) {
  const m = AI_MODEL.exercises[exId];
  if (!m) return null;
  const k = m.curve_pcs.length, nMeasures = m.names.length - k - 1;
  // Times are compared as ratios, so they are logged (as in training).
  const f = m.names.slice(0, nMeasures).map((name, i) => (m.logged[i] ? Math.log(Math.max(measures[name], 0.05)) : measures[name]));
  if (curve) {
    const x = shape(curve).map((v, i) => v - m.curve_mean[i]);
    const s = m.curve_pcs.map((pc) => pc.reduce((acc, p, i) => acc + p * x[i], 0));
    const rest = x.map((v, i) => v - s.reduce((acc, sj, j) => acc + sj * m.curve_pcs[j][i], 0));
    f.push(...s, Math.sqrt(rest.reduce((acc, v) => acc + v * v, 0) / rest.length));
  } else f.push(...Array(k + 1).fill(NaN));
  const z = f.map((v, i) => {
    let zi = Number.isFinite(v) ? (v - m.med[i]) / (m.sd[i] * m.allowance) : 0;   // a missing feature doesn't count
    if (m.sides[i] === "high") zi = Math.max(zi, 0);       // only the harmful direction counts:
    else if (m.sides[i] === "low") zi = Math.min(zi, 0);   // further / slower than the PT reps is fine
    return { name: m.names[i], z: zi };
  });
  return { score: Math.sqrt(z.reduce((acc, q) => acc + q.z * q.z, 0) / z.length), z };
}

export const gradeOf = (score) => 5 - GRADE_LIMITS.filter((lim) => score > lim).length;

// What the model's most-deviating feature means, as reason ids the app already has text for.
const TIMING = new Set(["duration_s", "rise_s", "return_s"]);
const AMOUNT = new Set(["excursion", "knee_bend", "lift", "depth", "body_rise", "top_line"]);
const FORM = { hip_lift: "hip_lifts", knee_bend_top: "knee_bends", trunk_move: "back_arches", hip_forward: "slides_forward",
  thigh_forward: "thigh_swings", trunk_lean: "trunk_leans", short_of_straight: "not_straight", lean_back: "leans_back",
  trunk_lean_max: "leans_far", hands_on_thighs: "pushes_hands", weight_shift: "weight_shift", valgus_left: "knee_caves",
  valgus_right: "knee_caves", valgus: "knee_caves", hip_drop: "hip_drops", pelvis_tilt: "pelvis_tilts", pelvis_roll: "hip_rolls",
  knee_at_stand: "not_upright" };
export function reasonFor(name, z) {
  if (TIMING.has(name)) return z < 0 ? "much_quicker" : "unlike_reference";
  if (AMOUNT.has(name)) return z < 0 ? "less_movement" : "too_far";
  if (name.startsWith("shape")) return "unlike_reference";
  return FORM[name] ?? "unlike_reference";
}
// Text for the reasons score.js has no words for.
export const AI_TIPS = { unlike_reference: "Move smoothly and steadily, like the guide", too_far: "Don't go quite so far",
  not_upright: "Stand all the way up", less_movement: "Move a little further, if it's comfortable", much_quicker: "Slow down a little" };

/**
 * Grade one rep from the engine. Drop-in for score.js scoreRep5.
 * @param rep     a rep from engine.analyze() (with rows and the per-rep measures)
 * @param exId    tracker exercise id
 * @param signal  result.signal from analyze() (its key names the main signal)
 * @returns {n, score: 1..5, reasons: [ids], deviation, worst: {name, z}, by: "ai"}  score is null if there is no model
 */
export function aiScoreRep(rep, exId, signal) {
  const d = deviation(exId, rep, signal ? repCurve(rep, signal.key) : null);
  if (!d) return { n: rep.n, score: null, reasons: [], deviation: null, worst: null, by: "ai" };
  const score = gradeOf(d.score);
  const ranked = d.z.filter((q) => Math.abs(q.z) >= 2).sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
  // Below 5: say why, starting with the feature furthest from the approved reps.
  const reasons = score < 5 ? [...new Set(ranked.slice(0, 2).map((q) => reasonFor(q.name, q.z)))] : [];
  return { n: rep.n, score, reasons, deviation: Math.round(d.score * 100) / 100, worst: ranked[0] ?? null, by: "ai" };
}

/** Session summary in the same shape score.js scoreSession5 returns (score, stars, main_fix, reps). */
export function aiScoreSession(result, exId) {
  const reps = result.reps.map((r) => aiScoreRep(r, exId, result.signal)).filter((r) => r.score != null);
  if (!reps.length) return { exercise: exId, score: null, stars: null, reps, label: "No reps", by: "ai" };
  const score = Math.round((10 * reps.reduce((a, r) => a + r.score, 0)) / reps.length) / 10;
  const counts = {};
  for (const r of reps) for (const id of r.reasons) counts[id] = (counts[id] || 0) + 1;
  return { exercise: exId, score, stars: Math.min(5, Math.max(1, Math.floor(score + 0.25))), reps, by: "ai",
    main_fix: Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    model: { trained_on_reps: AI_MODEL.exercises[exId].reps, people: AI_MODEL.exercises[exId].people, version: AI_MODEL.version } };
}
