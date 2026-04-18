# ShoesX ML + API + AR Demo Runbook

## 1) Create Python virtual environment

```bash
python -m venv .venv
```

Windows PowerShell:

```bash
.\.venv\Scripts\Activate.ps1
```

macOS/Linux:

```bash
source .venv/bin/activate
```

## 2) Install Python dependencies

```bash
pip install -r requirements.txt
```

## 3) Train the AI size model and generate artifacts

```bash
python backend/ml/train_size_model.py
```

Expected outputs:
- `ml_artifacts/size_model.joblib`
- `ml_artifacts/size_model_metrics.json`
- `ml_artifacts/size_model_feature_importance.json`

Legacy wrapper command (kept for compatibility):

```bash
python train_model.py
```

## 4) Run the FastAPI server

```bash
uvicorn main:app --reload --port 8000
```

Health check:

```bash
curl http://localhost:8000/health
```

## 5) Run the existing React frontend (unchanged UI)

```bash
npm install
npm run dev
```

Then open:
- `http://localhost:5173/fit-assurance`
- `http://localhost:5173/products`
- open any Product Details page from `/products` (example: `/product/aeroflex-runner` if present)
- `http://localhost:5173/profile`

## 6) Test AI endpoints with curl

```bash
curl -X POST http://localhost:8000/api/size/predict \
  -H "Content-Type: application/json" \
  -d "{\"gender\":\"Male\",\"foot_length_cm\":26.5,\"foot_width_cm\":9.8,\"category\":\"Running\",\"fit_preference\":\"Regular\",\"extra_cm\":1.5}"
```

Example response shape:

```json
{
  "recommended": {
    "uk": 8.0,
    "eu": 42,
    "us": 9.0
  },
  "confidence": 0.92,
  "message": "Recommended size: UK 8"
}
```

Legacy endpoint used by existing product pages is still available:

```bash
curl -X POST http://localhost:8000/predict \
  -H "Content-Type: application/json" \
  -d "{\"gender\":\"Male\",\"footLengthCm\":26.5,\"footWidthCm\":9.8,\"category\":\"Running\",\"preferredFit\":\"regular\"}"
```

## 7) Evidence locations

- `evidence/metrics_screenshot.png`
- `evidence/confusion_matrix.png`
- `evidence/ui_fit_recommendation.png`
- `evidence/ui_ar_3d.png`
