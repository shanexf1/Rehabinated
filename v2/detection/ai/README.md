# AI rep grader

Grades every rep 1 to 5 with a model **trained on the PT-approved reps**, in place of the
hand-written deduction rules (`frontend/detection/score.js`). Pose tracking and rep counting
are unchanged: MediaPipe Pose finds the joints, `engine.js` finds the reps, and this model
grades each rep.

## What the model is

A one-class "good rep" model per exercise. It learns what an approved rep looks like and
scores how far a new rep is from that. It is trained only on approved reps, because the
session has 136 of those and 4 wrong ones, which is too few to learn "wrong" from.

Input for one rep:
- **the movement curve**: the rep's main signal resampled to 101 points, reduced to its shape
  (2 principal components plus how much of the curve they can't explain);
- **the per-rep measures** the tracker already computes: how far, how long (rise, return,
  whole rep), and the exercise's form measures (trunk lean, hip lift, knee bend and so on).

Each feature is compared with the approved reps (robust centre and spread). Only the harmful
direction counts: moving further or slower than the PT reps is not marked down, except in the
four exercises where going too far is itself an error. The score is the root-mean-square of
those deviations and maps to a grade: up to 2.5 is 5, up to 3.5 is 4, up to 5.0 is 3, up to 7.0 is 2,
beyond is 1. Below 5, the feature furthest out names the reason shown to the patient.

Exercises recorded from one person have their spreads widened by 1.5 (a provisional
"new person" allowance), so a different body is not marked down as hard.

## How well it works

Data: the PT-supervised session of 2026-11-20 (`detection/reference/`): 14 clips, 2 people,
140 reps, of which the PT marked 4 wrong.

**Approved reps**, each graded by a model that never saw it: 134 of 136 grade 5,
2 grade 4, 0 grade 3 or less.

**The 4 wrong reps:** the model grades 2 of them below 5.

| Exercise | Approved reps | People | Held-out grades 5 / 4 / 3 or less | Wrong reps |
|---|---|---|---|---|
| glute bridge | 12 | 1 | 12 / 0 / 0 | none recorded |
| heel slide | 18 | 2 | 17 / 1 / 0 | none recorded |
| mini squat | 11 | 1 | 11 / 0 / 0 | none recorded |
| seated knee extension | 21 | 2 | 21 / 0 / 0 | none recorded |
| side lying abduction | 8 | 1 | 8 / 0 / 0 | rep 2 (too high): graded 5; rep 10 (too high): graded 5 |
| sit to stand | 11 | 1 | 11 / 0 / 0 | none recorded |
| sitting knee bend | 12 | 1 | 12 / 0 / 0 | none recorded |
| standing knee bend | 10 | 1 | 10 / 0 / 0 | rep 11 (trunk leans): graded 4; rep 12 (trunk leans): graded 3 |
| step up | 21 | 1 | 21 / 0 / 0 | none recorded |
| straight leg raise | 12 | 1 | 11 / 1 / 0 | none recorded |

**A new person** (train on one person, grade the other person's approved reps, allowance 1.5):

| Exercise | Trained on | Other person's reps | Graded 5 / 4 / 3 or less |
|---|---|---|---|
| heel slide | P01 (8 reps) | 10 | 10 / 0 / 0 |
| heel slide | P02 (10 reps) | 8 | 0 / 1 / 7 |
| seated knee extension | P01 (10 reps) | 11 | 11 / 0 / 0 |
| seated knee extension | P02 (11 reps) | 10 | 4 / 6 / 0 |

## What this means

- **It misses the two "too high" abduction reps.** They are only slightly higher than the
  approved ones, and 8 approved reps are not enough to draw that line.
- **It does not generalise to new people yet.** In one direction the other person's good
  reps all grade 5; in the other direction most are marked down. With one person for 8 of
  the 10 exercises, the model cannot tell "wrong" from "a different body".
- **The held-out figures are optimistic:** reps from the same clip resemble each other.
- **The rule-based score** flags all 4 wrong reps on these clips, but its limits were tuned
  on these same clips, so the two are not compared on equal terms.
- **Not a clinical score.** A PT has to review the model and the grade limits before any
  patient use.

To make it reliable: record 5 or more people per exercise, and deliberately wrong reps with
the PT's labels. With labelled wrong reps a classifier can replace the one-class model.

## Files

| File | What it does |
|---|---|
| `detection/ai/train_ai_grader.py`, `ai_model.py` | Train and evaluate; write the three files below |
| `frontend/detection/ai-model.js` | The trained model (generated) |
| `detection/ai/report.json` | The evaluation numbers above (generated) |
| `detection/ai/expected_scores.json` | Every rep's score, so the browser grader is checked against Python (generated) |
| `frontend/detection/ai-grade.js` | Browser grader: `aiScoreRep`, `aiScoreSession` |
| `detection/tests/ai.test.mjs` | Tests, including the known limits |

Retrain after new PT-labelled clips are added to `detection/reference/` (see the tools in
`detection/tools/`):

```
cd v2 && python3 detection/ai/train_ai_grader.py && cd detection && npm test
```

Needs Python 3 with numpy.

## In the app

`frontend/detection-live.js` calls `aiScoreRep` for every finished rep. The rule-based score
is still computed beside it: `CAM.compare` holds both for every rep, `?grader=rules` switches
the app back to the rules, and an exercise without a model falls back to them automatically.
The rule-based form checks still supply the live cues and the specific correction text.
