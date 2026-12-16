"""Evaluate the smart-helmet crash model on the six recordings in collected_data/.

1. notebook   - the training notebook's own protocol (windows from all recordings
                pooled, scaler fit on everything, random 80/20 split). Leaky.
2. grouped    - same model and training, but whole recordings are held out:
                every fold tests on one normal + one accident recording never
                seen in training (3 x 3 = 9 folds), scaler fit on training only.
3. replay     - the held-out recordings are streamed through the firmware's
                alarm logic (stride 5, p >= 0.80 twice in a row, >= 1.5 g impact
                gate, 10 s cancel window + 0.5 s guard + 2 s buffer refill).
4. deployed   - the shipped accident_model_tflm.tflite, run with the TFLite
                interpreter through the same replay. It was trained on all six
                recordings, so this is in-sample.
Also replays the firmware's threshold fallback (crash_detector.cpp).

Usage:  pip install -r requirements.txt
        python evaluate.py            # writes ../results/evaluation.json

Units: CSVs hold accel in half-g units (logged at the old 16384 LSB/g scale with
the sensor at +-4 g), gyro in deg/s. The model consumes these units unchanged.
"""
import json, os, sys, glob, itertools
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
import numpy as np, pandas as pd
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
import tensorflow as tf
from tensorflow import keras
from tensorflow.keras import layers

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = sys.argv[1] if len(sys.argv) > 1 else HERE
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, "..", "results", "evaluation.json")
SEEDS = [0, 1, 2]
W, STEP, FEAT = 100, 50, ["ax", "ay", "az", "gx", "gy", "gz"]
HZ = 50
ACCEL_UNITS = 0.5            # MODEL_ACCEL_UNITS
P_THR, HITS, STRIDE, GATE_G = 0.80, 2, 5, 1.5
CANCEL_S, GUARD_S = 10.0, 0.5
# threshold fallback (config.h / crash_detector.cpp)
ACC_G, HARD_G, TILT, CONF, DECAY, COOLDOWN_S = 2.5, 3.5, 60, 0.7, 0.85, 3.0

recs = []
for label in ["normal", "accident"]:
    for f in sorted(glob.glob(f"{DATA}/collected_data/{label}/*.csv")):
        d = pd.read_csv(f)
        recs.append(dict(name=os.path.basename(f)[:-4], label=label, y=int(label == "accident"),
                         x=d[FEAT].values.astype(np.float32),
                         pitch=d["pitch"].values, roll=d["roll"].values))
normals = [r for r in recs if r["y"] == 0]
accidents = [r for r in recs if r["y"] == 1]


def windows(x):
    return np.stack([x[i:i + W] for i in range(0, len(x) - W + 1, STEP)])


def build(seed):
    keras.utils.set_random_seed(seed)
    m = keras.Sequential([
        layers.Input(shape=(W, len(FEAT))),
        layers.Conv1D(16, 3, activation="relu"), layers.MaxPooling1D(2),
        layers.Conv1D(32, 3, activation="relu"), layers.GlobalAveragePooling1D(),
        layers.Dense(16, activation="relu"), layers.Dropout(0.3),
        layers.Dense(1, activation="sigmoid")])
    m.compile(optimizer="adam", loss="binary_crossentropy", metrics=["accuracy"])
    return m


def fit(m, X, y):
    m.fit(X, y, epochs=50, batch_size=32, validation_split=0.2, verbose=0)
    return m


def magG(x):
    return np.linalg.norm(x[:, :3], axis=1) / ACCEL_UNITS


def replay_ml(x, predict, mean, scale):
    """Stream one recording through the firmware's ML alarm logic. Returns alarm times (s)."""
    n = len(x); mags = magG(x)
    alarms, hits, t = [], 0, 0
    start = 0  # sample index where the current buffer began filling
    while True:
        # As mlCrashDetected(): the call that fills the buffer counts as 1 of STRIDE,
        # so the first inference is STRIDE-1 samples after the buffer is full.
        idx = list(range(start + W - 1 + STRIDE - 1, n, STRIDE))
        if not idx:
            break
        batch = np.stack([(x[i - W + 1:i + 1] - mean) / scale for i in idx]).astype(np.float32)
        probs = predict(batch)
        fired = None
        hits = 0
        for i, p in zip(idx, probs):
            w = mags[i - W + 1:i + 1]
            impact = np.max(np.abs(w - w.mean())) >= GATE_G
            hits = hits + 1 if (p >= P_THR and impact) else 0
            if hits >= HITS:
                fired = i; break
        if fired is None:
            break
        alarms.append(fired / HZ)
        start = fired + 1 + int((CANCEL_S + GUARD_S) * HZ)
    return alarms


def replay_threshold(r):
    a = magG(r["x"]); conf, cool_until, alarms, i = 0.0, -1, [], 0
    while i < len(a):
        if i >= cool_until:
            conf *= DECAY
            if a[i] > ACC_G: conf += 0.4
            if abs(r["pitch"][i]) > TILT or abs(r["roll"][i]) > TILT: conf += 0.4
            if a[i] > HARD_G: conf = 1.0
            conf = min(max(conf, 0.0), 1.0)
            if conf >= CONF:
                alarms.append(i / HZ)
                conf = 0.0
                i += int((CANCEL_S + GUARD_S) * HZ)
                cool_until = i + int(COOLDOWN_S * HZ)  # resetCrashDetector on return
                continue
        i += 1
    return alarms


def summarise_replay(per_rec):
    nm = [v for v in per_rec if v["label"] == "normal"]
    ac = [v for v in per_rec if v["label"] == "accident"]
    mins = sum(v["duration_s"] for v in nm) / 60
    return dict(
        normal_false_alarms=sum(len(v["alarms"]) for v in nm),
        normal_minutes=round(mins, 2),
        false_alarms_per_min=round(sum(len(v["alarms"]) for v in nm) / mins, 2),
        normal_recordings_with_alarm=f'{sum(1 for v in nm if v["alarms"])}/{len(nm)}',
        accident_recordings_detected=f'{sum(1 for v in ac if v["alarms"])}/{len(ac)}',
        median_time_to_first_alarm_s=(round(float(np.median([v["alarms"][0] for v in ac if v["alarms"]])), 2)
                                      if any(v["alarms"] for v in ac) else None))


res = dict(recordings=[dict(name=r["name"], label=r["label"], samples=len(r["x"]),
                            duration_s=round(len(r["x"]) / HZ, 1)) for r in recs])

# ---- 1. notebook protocol ------------------------------------------------
pooled = {lab: np.concatenate([r["x"] for r in recs if r["y"] == lab]) for lab in (0, 1)}
Xn = np.concatenate([windows(pooled[0]), windows(pooled[1])])
yn = np.array([0] * len(windows(pooled[0])) + [1] * len(windows(pooled[1])))
sc = StandardScaler().fit(Xn.reshape(-1, 6))
Xn_s = sc.transform(Xn.reshape(-1, 6)).reshape(Xn.shape)
nb = []
for s in SEEDS:
    Xtr, Xte, ytr, yte = train_test_split(Xn_s, yn, test_size=0.2, random_state=42, stratify=yn)
    m = fit(build(s), Xtr, ytr)
    nb.append(float(m.evaluate(Xte, yte, verbose=0)[1]))
res["notebook"] = dict(windows=int(len(yn)), normal=int((yn == 0).sum()), accident=int((yn == 1).sum()),
                       test_windows=int(round(len(yn) * 0.2)), acc_per_seed=nb, acc_mean=float(np.mean(nb)))
print("notebook protocol acc:", nb, flush=True)

# ---- 2+3. grouped folds + replay ------------------------------------------
folds, replay_rows, thr_rows = [], [], []
for (nr, ar) in itertools.product(normals, accidents):
    train = [r for r in recs if r is not nr and r is not ar]
    Xtr = np.concatenate([windows(r["x"]) for r in train])
    ytr = np.concatenate([[r["y"]] * len(windows(r["x"])) for r in train])
    fsc = StandardScaler().fit(np.concatenate([r["x"] for r in train]))
    norm = lambda X: ((X - fsc.mean_) / fsc.scale_).astype(np.float32)
    for s in SEEDS:
        m = fit(build(s), norm(Xtr), ytr)
        pred = lambda B, m=m: m.predict(B, verbose=0, batch_size=512).ravel()
        row = dict(test_normal=nr["name"], test_accident=ar["name"], seed=s)
        for r, key in ((nr, "normal"), (ar, "accident")):
            p = pred(norm(windows(r["x"])))
            row[f"{key}_window_recall"] = float(((p >= 0.5) == r["y"]).mean())
            row[f"{key}_windows"] = int(len(p))
            al = replay_ml(r["x"], pred, fsc.mean_, fsc.scale_)
            replay_rows.append(dict(fold=f'{nr["name"]}|{ar["name"]}', seed=s, name=r["name"], label=key,
                                    duration_s=len(r["x"]) / HZ, alarms=al))
        row["balanced_acc"] = (row["normal_window_recall"] + row["accident_window_recall"]) / 2
        row["acc"] = ((row["normal_window_recall"] * row["normal_windows"] +
                       row["accident_window_recall"] * row["accident_windows"]) /
                      (row["normal_windows"] + row["accident_windows"]))
        folds.append(row)
        print(f'fold {nr["name"]} + {ar["name"]} seed {s}: normal {row["normal_window_recall"]:.3f} '
              f'accident {row["accident_window_recall"]:.3f} | replay alarms '
              f'{[len(v["alarms"]) for v in replay_rows[-2:]]}', flush=True)

ba = [f["balanced_acc"] for f in folds]
res["grouped"] = dict(
    folds=folds, n_runs=len(folds),
    acc_mean=float(np.mean([f["acc"] for f in folds])),
    balanced_acc_mean=float(np.mean(ba)), balanced_acc_min=float(np.min(ba)), balanced_acc_max=float(np.max(ba)),
    normal_recall_mean=float(np.mean([f["normal_window_recall"] for f in folds])),
    accident_recall_mean=float(np.mean([f["accident_window_recall"] for f in folds])))
res["replay_grouped"] = dict(per_recording=replay_rows, summary=summarise_replay(replay_rows),
                             note="each held-out recording is replayed once per (fold, seed): "
                                  "every recording appears in 3 folds x 3 seeds = 9 replays")

# ---- threshold fallback ----------------------------------------------------
thr = [dict(name=r["name"], label=r["label"], duration_s=len(r["x"]) / HZ, alarms=replay_threshold(r)) for r in recs]
res["replay_threshold"] = dict(per_recording=thr, summary=summarise_replay(thr))

# ---- 4. deployed TFLite model (in-sample) ----------------------------------
interp = tf.lite.Interpreter(model_path=f"{DATA}/accident_model_tflm.tflite")
interp.allocate_tensors()
inp, out = interp.get_input_details()[0], interp.get_output_details()[0]
MEAN = np.array([-0.34170, 0.08284, 0.32142, 7.12351, -11.35888, 7.33811], np.float32)
SCALE = np.array([0.62090, 0.73600, 0.75600, 157.84258, 141.33477, 136.48935], np.float32)


def tfl(B):
    o = []
    for b in B:
        interp.set_tensor(inp["index"], b[None].astype(np.float32)); interp.invoke()
        o.append(float(interp.get_tensor(out["index"]).ravel()[0]))
    return np.array(o)


dep = []
for r in recs:
    p = tfl(((windows(r["x"]) - MEAN) / SCALE))
    dep.append(dict(name=r["name"], label=r["label"], duration_s=len(r["x"]) / HZ,
                    window_correct=float(((p >= 0.5) == r["y"]).mean()),
                    alarms=replay_ml(r["x"], tfl, MEAN, SCALE)))
res["replay_deployed_in_sample"] = dict(per_recording=dep, summary=summarise_replay(dep),
                                        input_shape=[int(v) for v in inp["shape"]])

json.dump(res, open(OUT, "w"), indent=1)
print(json.dumps({k: res[k] for k in ("notebook",)}, indent=1))
print("grouped:", {k: v for k, v in res["grouped"].items() if k != "folds"})
print("replay grouped:", res["replay_grouped"]["summary"])
print("threshold:", res["replay_threshold"]["summary"])
print("deployed (in-sample):", res["replay_deployed_in_sample"]["summary"],
      [(d["name"], len(d["alarms"]), round(d["window_correct"], 3)) for d in dep])
