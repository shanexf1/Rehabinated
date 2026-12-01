# Rehabinated v2: CoRehab app with an AI rep grader

The patient and PT apps, backend and detection code from the team's CoRehab repo
([KritAGus/CoRehab](https://github.com/KritAGus/CoRehab), commit `23d29a6`, 2026-11-26),
with one change: **reps are graded by a trained model instead of hand-written rules.**
Version 2.1 trains that model on augmented data.

- Patient app: https://shanexf1.github.io/Rehabinated/v2/frontend/patient.html
- App chooser: https://shanexf1.github.io/Rehabinated/v2/frontend/

On GitHub Pages there is no backend, so the apps run as the prototype with demo data; the
camera, rep counting and grading work. For the full system run the backend
(`python backend/test_server.py`, see `frontend/README.md` and `docs/API.md`).

## What changed from CoRehab

| | CoRehab | This version |
|---|---|---|
| Pose tracking | MediaPipe Pose (Full) | same |
| Rep counting, form checks, live guide, voice | rule engine | same |
| **1 to 5 grade per rep** | deduction rules (`score.js`) | **trained good-rep model (`ai-grade.js`, `ai-model.js`)** |
| Correction text | from the rule checks | from the rule checks, or the model's most deviating feature |

New files: `frontend/detection/ai-grade.js`, `frontend/detection/ai-model.js`, `detection/ai/`,
`detection/tests/ai.test.mjs`. Changed: `frontend/detection-live.js` (grader call, a line on
the summary card saying which grader was used), `detection/package.json` (test list).
Everything else is CoRehab's, unchanged.

Add `?grader=rules` to the patient app's address to grade with the original rules.

## How good is the AI grader

Read [`detection/ai/README.md`](detection/ai/README.md) before relying on it. The model is
trained on the one PT-labelled session (140 reps, 2 people), augmented with virtual people
(the approved reps as another body might do them) and synthetic wrong reps (a good rep with
one of the team's errors injected). On real reps:

| | No augmentation | With augmentation (shipped, v2.1) |
|---|---|---|
| Approved reps graded 5, by a model that never saw them | 127 of 136 | 136 of 136 |
| Of the 4 reps the PT marked wrong (never trained on), marked down | 2 | 3 |
| A new person's good reps graded 5 | 22 of 39 | 36 of 39 |

Over 4 random seeds the augmented figures are 134 to 136 of 136 and 30 to 36 of 39; the wrong
reps are 3 of 4 every time. The synthetic wrong reps come from the team's own error limits,
so for those errors the model mostly re-learns the rules. It is a prototype for the course
project, not a clinical score.

## Tests

```
cd v2/detection && npm test     # 163 tests: CoRehab's own, plus the AI grader
```

The patient app was also run in headless Chrome with a stand-in pose model: normal reps
grade 5, rushed reps are marked down with "Slide more slowly", and `?grader=rules` works.

## Credits and AI use

App, backend, detection engine, PT reference data and tools: the CoRehab team. CoRehab has
no licence file, so ask the team before reusing this outside the project.

The AI grader (model, training script, browser grader, tests) and this README were built
with Claude (Anthropic).
