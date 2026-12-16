"""Build site/assets/data.js from files in this repo.

- the six recordings in ml-data/collected_data/ (50 Hz, model units)
- the shipped model's weights, read from ml-data/accident_model_tflm.tflite
- the firmware's scaler and alarm settings (SmartHelmet/ml_crash_detector.cpp, config.h)
- results/evaluation.json, results/latency.json and results/inference.json

The browser replays the recordings through a JavaScript copy of the model and
the firmware's alarm rule. `reference` holds this script's numpy forward pass
for a few windows so the JS port can be checked against it.

    pip install tflite==2.18.0 numpy
    python tools/build_site_data.py
"""
from __future__ import annotations

import csv
import json
import re
from pathlib import Path

import numpy as np
import tflite

ROOT = Path(__file__).resolve().parents[1]
ML = ROOT / "ml-data"
FW = ROOT / "SmartHelmet"
OUT = ROOT / "site" / "assets" / "data.js"
FEATURES = ["ax", "ay", "az", "gx", "gy", "gz"]


def weights():
    """Read the conv and dense layers from the model's operator graph, in order."""
    buf = (ML / "accident_model_tflm.tflite").read_bytes()
    model = tflite.Model.GetRootAsModel(buf, 0)
    g = model.Subgraphs(0)
    names = {v: k for k, v in vars(tflite.BuiltinOperator).items() if not k.startswith("_")}

    def array(ti):
        t = g.Tensors(ti)
        b = model.Buffers(t.Buffer())
        raw = buf[b.Offset(): b.Offset() + b.Size()] if b.Offset() > 1 else b.DataAsNumpy().tobytes()
        return np.frombuffer(raw, "<f4").reshape(t.ShapeAsNumpy()).astype(np.float64)

    layers = {"CONV_2D": [], "FULLY_CONNECTED": []}
    for i in range(g.OperatorsLength()):
        op = g.Operators(i)
        kind = names[model.OperatorCodes(op.OpcodeIndex()).BuiltinCode()]
        if kind in layers:
            ins = op.InputsAsNumpy()
            layers[kind].append((array(ins[1]), array(ins[2])))
    (c1w, c1b), (c2w, c2b) = layers["CONV_2D"]
    (d1w, d1b), (d2w, d2b) = layers["FULLY_CONNECTED"]
    return {"conv1_w": c1w[:, 0], "conv1_b": c1b,      # conv weights [out][k][in]
            "conv2_w": c2w[:, 0], "conv2_b": c2b,
            "dense1_w": d1w, "dense1_b": d1b,          # dense weights [out][in]
            "dense2_w": d2w, "dense2_b": d2b}


def forward(W, x):
    """numpy copy of the network (valid conv, ReLU, max-pool 2, conv, ReLU, GAP, dense, ReLU, dense, sigmoid)."""
    def conv(x, w, b):
        o, k, _ = w.shape
        n = x.shape[0] - k + 1
        y = np.stack([np.einsum("ki,oki->o", x[t:t + k], w) for t in range(n)]) + b
        return np.maximum(y, 0)
    h = conv(x, W["conv1_w"], W["conv1_b"])
    h = h[: (len(h) // 2) * 2].reshape(-1, 2, h.shape[1]).max(axis=1)
    h = conv(h, W["conv2_w"], W["conv2_b"])
    h = h.mean(axis=0)
    h = np.maximum(W["dense1_w"] @ h + W["dense1_b"], 0)
    z = (W["dense2_w"] @ h + W["dense2_b"])[0]
    return float(1 / (1 + np.exp(-z)))


def firmware_constants():
    src = (FW / "ml_crash_detector.cpp").read_text()
    arr = lambda name: [float(v) for v in re.search(name + r"\[\]\s*=\s*\{([^}]*)\}", src).group(1).split(",")]
    cfg = (FW / "config.h").read_text()
    num = lambda name: float(re.search(r"#define\s+" + name + r"\s+([0-9.]+)", cfg).group(1))
    return {
        "mean": arr("MEAN"), "scale": arr("SCALE"),
        "window": 100, "stride": int(num("ML_INFERENCE_STRIDE")),
        "p_threshold": num("ML_CRASH_THRESHOLD"), "hits": int(num("ML_CONSECUTIVE_HITS")),
        "impact_gate_g": num("ML_IMPACT_GATE_G"), "accel_units": num("MODEL_ACCEL_UNITS"),
        "cancel_ms": num("CANCEL_WINDOW_MS"), "sample_ms": num("IMU_SAMPLE_INTERVAL_MS"),
    }


def recordings():
    recs = []
    for label in ("normal", "accident"):
        for f in sorted((ML / "collected_data" / label).glob("*.csv")):
            rows = list(csv.DictReader(open(f)))
            recs.append({
                "name": f.stem, "label": label,
                "x": [[round(float(r[k]), 4 if k[0] == "a" else 2) for k in FEATURES] for r in rows],
            })
    return recs


def main():
    W = weights()
    fw = firmware_constants()
    recs = recordings()

    # Check the port against the evaluation: per-recording window accuracy must match
    ev = json.loads((ROOT / "results" / "evaluation.json").read_text())
    target = {d["name"]: d["window_correct"] for d in ev["replay_deployed_in_sample"]["per_recording"]}
    mean, scale = np.array(fw["mean"]), np.array(fw["scale"])
    for r in recs:
        x = np.array(r["x"], dtype=np.float64)
        wins = [x[i:i + 100] for i in range(0, len(x) - 99, 50)]
        acc = np.mean([(forward(W, (w - mean) / scale) >= 0.5) == (r["label"] == "accident") for w in wins])
        assert abs(acc - target[r["name"]]) < 1e-9, (r["name"], acc, target[r["name"]])

    reference = []
    for r in recs:
        x = np.array(r["x"], dtype=np.float64)
        for start in (0, len(x) // 2):
            reference.append({"recording": r["name"], "start": start,
                              "p": forward(W, (x[start:start + 100] - mean) / scale)})

    model = {k: np.asarray(W[k]).round(7).tolist() for k in
             ("conv1_w", "conv1_b", "conv2_w", "conv2_b", "dense1_w", "dense1_b", "dense2_w", "dense2_b")}
    model["params"] = int(sum(np.asarray(W[k]).size for k in model))
    model["bytes"] = (ML / "accident_model_tflm.tflite").stat().st_size

    lat = json.loads((ROOT / "results" / "latency.json").read_text())
    summary = {
        "grouped": {k: v for k, v in ev["grouped"].items() if k != "folds"},
        "notebook": ev["notebook"],
        "replay_ml": ev["replay_grouped"]["summary"],
        "replay_threshold": ev["replay_threshold"]["summary"],
        "deployed_alarms": {d["name"]: d["alarms"] for d in ev["replay_deployed_in_sample"]["per_recording"]},
        "threshold_alarms": {d["name"]: d["alarms"] for d in ev["replay_threshold"]["per_recording"]},
        "latency": lat,
        "inference": json.loads((ROOT / "results" / "inference.json").read_text()),
    }
    data = {"firmware": fw, "model": model, "recordings": recs, "reference": reference, "results": summary}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("// Generated by tools/build_site_data.py. Do not edit.\nwindow.HELMET = "
                   + json.dumps(data, separators=(",", ":")) + ";\n", encoding="utf-8")
    print(f"wrote {OUT} ({OUT.stat().st_size // 1024} KB), {model['params']} weights, {len(recs)} recordings")


if __name__ == "__main__":
    main()
