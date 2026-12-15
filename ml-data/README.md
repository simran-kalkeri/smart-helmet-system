# ML data and training

Tools to record labelled IMU data from the helmet, train the crash CNN and get it onto the ESP32. See the [main README](../README.md) for how the model is used on-device.

## Pipeline

1. **Record:** flash the firmware, then run `python data_collector.py` (serial, 115200 baud) and use `collect normal`, `collect accident` or `collect edge_case`. Each session is saved as a CSV in `collected_data/<label>/`.
2. **Train:** open `Smart_Helmet_ML_Training.ipynb` in Google Colab, upload the `normal` and `accident` CSVs and run all cells. It builds 2 s windows (100 samples, 50% overlap) of `ax, ay, az, gx, gy, gz`, fits a `StandardScaler`, trains the 1D-CNN and exports `accident_model.tflite` and `scaler_params.json`.
3. **Convert for TFLite Micro:** copy `accident_model.tflite` here and run

   ```bash
   pip install tflite==2.18.0 numpy
   python make_tflm_model.py   # writes accident_model_tflm.tflite and ../SmartHelmet/accident_model.h
   ```

   The notebook converts with `Optimize.DEFAULT`, which stores one layer's weights as int8 with float input. TFLite Micro can't run that, so the script dequantizes those weights to float32.
4. **Copy the scaler:** put the values from `scaler_params.json` into `MEAN` and `SCALE` in `../SmartHelmet/ml_crash_detector.cpp`.

`helmet-server/test/consistency.test.js` checks steps 3 and 4: the header must be byte-identical to `accident_model_tflm.tflite`, and the firmware's scaler must match `scaler_params.json`.

## CSV format

`timestamp_ms, ax, ay, az, gx, gy, gz, pitch, roll, label` at 50 Hz (20 ms).

- **Accelerations are in half-g units.** The original recordings were made while the firmware divided +-4 g readings by the +-2 g factor, so a helmet at rest reads about 0.5. The firmware now reads true g and multiplies by `MODEL_ACCEL_UNITS` (0.5, in `config.h`) both before inference and when logging, so new recordings match the existing data and scaler. If you ever retrain from recordings in true g, set `MODEL_ACCEL_UNITS` to 1.0.
- Gyroscope in deg/s, pitch and roll in degrees.

## Evaluation

`python evaluate.py` re-trains the notebook's model with whole recordings held out (9 folds × 3 seeds), replays the held-out recordings through the firmware's alarm rule, replays the threshold fallback, and runs the shipped `accident_model_tflm.tflite`. It writes `../results/evaluation.json`; the numbers are summarised in the [main README](../README.md#results).

## Known limitations

- Six recordings (3 `normal`, 3 `accident`, about 5 minutes) from one person on one evening. The `accident` sessions are about a minute each of hitting and shaking the helmet by hand, not single crash events.
- The notebook splits windows randomly. With 50% overlap, windows from the same recording end up in both train and test, so the accuracy it prints (about 91%) is optimistic; `evaluate.py` holds out whole recordings (86.5% balanced).
- `edge_case` recordings (shakes, bumps) are collected but not used in training yet.

## Files

| File | |
|---|---|
| `collected_data/` | The six recordings the shipped model was trained on |
| `data_collector.py` | Serial collector for the firmware's logging mode |
| `evaluate.py` | Held-out evaluation and firmware alarm replay |
| `Smart_Helmet_ML_Training.ipynb` | Colab training notebook |
| `make_tflm_model.py` | Hybrid-quantized model to float32 TFLite Micro model and C header |
| `accident_model.tflite` | Model as exported by the notebook |
| `accident_model_tflm.tflite` | The float32 model the firmware runs |
| `scaler_params.json` | Feature scaling from training |
