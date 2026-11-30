"""Shared pieces of the AI grader: features, the good-rep model, evaluation helpers."""
import csv, glob, os
import numpy as np

SKIP = {"clip", "exercise", "view", "rep", "start_video_s", "end_video_s", "app_flags", "pt_label", "peak"}
# Which direction of a measure is the harmful one. "high": larger is worse (error-like);
# "low": smaller is worse (less movement, faster). Unlisted measures count both ways.
HIGH = {"hip_lift", "knee_bend_top", "trunk_move", "hip_forward", "thigh_forward", "trunk_lean", "short_of_straight", "lean_back",
        "trunk_lean_max", "hands_on_thighs", "weight_shift", "valgus_left", "valgus_right", "valgus", "hip_drop", "pelvis_tilt",
        "pelvis_roll", "knee_at_stand"}
LOW = {"excursion", "knee_bend", "lift", "depth", "body_rise", "duration_s", "rise_s", "return_s"}
IGNORE = {"knee_max", "knee_at_start", "knee_at_top", "hand_on_rail"}
# Exercises where going too far is itself an error: the amount counts both ways there.
TOO_FAR = {"straight_leg_raise": {"lift", "excursion"}, "side_lying_abduction": {"lift", "excursion"},
           "mini_squat": {"depth", "excursion"}, "glute_bridge": {"top_line", "excursion"}}

# Times are compared as ratios (twice as fast is as far off as twice as slow), so they are logged.
LOGGED = {"duration_s", "rise_s", "return_s"}
def transform(cols, m):
    m = np.array(m, float)
    for i, c in enumerate(cols):
        if c in LOGGED: m[..., i] = np.log(np.maximum(m[..., i], 0.05))
    return m

def side_of(ex, col):
    if col in TOO_FAR.get(ex, ()): return "both"
    return "high" if col in HIGH else "low" if col in LOW else "both"

def load(ref_dir):
    data = {}
    for f in sorted(glob.glob(os.path.join(ref_dir, "*", "*_reps.csv"))):
        ex = os.path.basename(os.path.dirname(f))
        reps = list(csv.DictReader(open(f, encoding="utf-8-sig")))
        curves = {(r["clip"], r["rep"]): [float(r[f"p{i}"]) for i in range(101)]
                  for r in csv.DictReader(open(f.replace("_reps.csv", "_curves.csv"), encoding="utf-8-sig"))}
        cols = [c for c in reps[0] if c not in SKIP and c not in IGNORE]
        rows = [dict(clip=r["clip"], rep=int(r["rep"]), person=r["clip"].split("_P-anon-")[1][:2], ok=r["pt_label"].strip() == "correct",
                     label=r["pt_label"], m=np.array([float(r[c]) if r[c] not in ("", "nan") else np.nan for c in cols]),
                     c=np.array(curves[(r["clip"], r["rep"])])) for r in reps]
        # drop measures that duplicate another one (e.g. knee_bend == peak == excursion + start)
        M = np.array([r["m"] for r in rows]); keep = []
        for j in range(M.shape[1]):
            if np.nanstd(M[:, j]) < 1e-9: continue
            if any(abs(np.corrcoef(M[:, j], M[:, k])[0, 1]) > 0.995 for k in keep): continue
            keep.append(j)
        for r in rows: r["m"] = r["m"][keep]
        data[ex] = dict(cols=[cols[j] for j in keep], rows=rows)
    return data

def shape(c):
    """Shape of the movement only: starts at 0, largest swing = 1 (how far is a separate feature)."""
    c = np.asarray(c, float) - c[0]
    return c / (np.abs(c).max() or 1.0)

def rscale(x):
    med = np.nanmedian(x, axis=0)
    mad = 1.4826 * np.nanmedian(np.abs(x - med), axis=0)
    floor = np.maximum(0.25 * np.nanstd(x, axis=0), 0.02 * np.maximum(np.abs(med), 1e-6)) + 1e-9
    return med, np.maximum(mad, floor)

class GoodRep:
    """Per exercise: robust centre/spread of each measure, 2 principal components of the curve
    shape and the leftover (how unlike any approved curve). Score = RMS of the harmful-side z."""
    K = 2
    def fit(self, ex, cols, rows, kappa=1.0):
        self.ex, self.cols, self.kappa = ex, cols, kappa
        M = transform(cols, [r["m"] for r in rows]); C = np.array([shape(r["c"]) for r in rows])
        self.cmean = C.mean(0); X = C - self.cmean
        k = max(1, min(self.K, len(C) - 2)); self.pc = np.linalg.svd(X, full_matrices=False)[2][:k]
        S = X @ self.pc.T; res = np.sqrt(((X - S @ self.pc) ** 2).mean(1)) * len(C) / max(1, len(C) - k - 1)
        F = np.column_stack([M, S, res])
        self.names = list(cols) + [f"shape_{i + 1}" for i in range(k)] + ["shape_other"]
        self.sides = [side_of(ex, c) for c in cols] + ["both"] * k + ["high"]
        self.med, self.sd = rscale(F)
        self.n = len(rows)
        return self
    def z(self, m, c):
        x = shape(c) - self.cmean; s = x @ self.pc.T
        f = np.concatenate([transform(self.cols, m), s, [np.sqrt(((x - s @ self.pc) ** 2).mean())]])
        z = np.nan_to_num((f - self.med) / (self.sd * self.kappa))
        for i, sd in enumerate(self.sides):
            if sd == "high": z[i] = max(z[i], 0.0)
            elif sd == "low": z[i] = min(z[i], 0.0)
        return z
    def score(self, m, c):
        z = self.z(m, c); i = int(np.argmax(np.abs(z)))
        return float(np.sqrt((z ** 2).mean())), self.names[i], float(z[i])

def loo_scores(ex, d, kappa=1.0):
    good = [r for r in d["rows"] if r["ok"]]
    g = [GoodRep().fit(ex, d["cols"], good[:i] + good[i + 1:], kappa).score(r["m"], r["c"]) for i, r in enumerate(good)]
    full = GoodRep().fit(ex, d["cols"], good, kappa)
    b = [(r, *full.score(r["m"], r["c"])) for r in d["rows"] if not r["ok"]]
    return g, b, full
