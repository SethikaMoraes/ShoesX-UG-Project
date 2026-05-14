# ShoesX

## Project Overview

ShoesX is an academic software project that combines an online shoe store with an AI-based shoe size recommendation system. The system includes a React frontend, Supabase cloud services, and a FastAPI backend with a machine learning model for footwear size prediction.

## Main Functions

- Browse products and view product details
- View selected shoes in 3D
- Use the AI Size Finder to get a size recommendation
- Manage favourites, cart, checkout, and order status
- Maintain a user profile and saved measurements
- Manage products, orders, users, FAQ, and chat through the admin panel

## Technology Stack

- Frontend: React, Vite, Tailwind CSS, React Router
- Backend API: FastAPI, Python
- Machine Learning: scikit-learn, pandas, NumPy, OpenCV
- Database and Authentication: Supabase

## Viva Demo Reference

If an assessor asks for a quick live demonstration, keep the presentation short and move directly through the working artefact:

1. Show product browsing and a product detail page.
2. Show the 3D/AR product viewer.
3. Open Fit Assurance, enter or scan measurements, and generate a size recommendation.
4. Add a product to cart and show the checkout/order flow.
5. Sign in as admin and show dashboard, products, orders, users, FAQs, and live chat.
6. Open Supabase to show database tables such as `users_profile`, `products`, `orders`, `chats`, `chat_messages`, and `shoe_size_scans`.

## Project Files

| File or Folder | Description |
| --- | --- |
| `src/` | Main frontend source code including pages, components, contexts, hooks, and services |
| `public/` | Static assets such as product images, videos, and 3D shoe models |
| `backend/app/` | Backend API services, schemas, and business logic |
| `backend/ml/` | Machine learning training and model-related code |
| `ml_artifacts/` | Saved trained model files and generated ML outputs |
| `sql/` | Supabase database setup and policy scripts |
| `tests/` | Automated test files for backend and prediction features |
| `evidence/` | Screenshots and supporting images for academic evidence |
| `legacy/` | Archived older version of the project |
| `main.py` | Main FastAPI application entry point |
| `train_model.py` | Compatibility script for training the model |
| `footwear_dataset.csv` | Dataset used for shoe size prediction work |
| `size_chart.csv` | Size conversion and chart reference data |
| `.env.example` | Sample environment variable file |
| `QA_CHECKLIST.md` | Quality assurance checklist for testing |
| `RISK_REGISTER.md` | Project risk tracking document |
| `CODE_SNAP_SEGMENTS.md` | Code snapshot references for submission/reporting |

## System Requirements

- Node.js and npm
- Python 3.10 or later
- Internet connection for Supabase services

## Setup Instructions

### 1. Install frontend dependencies

```bash
npm install
```

### 2. Create and activate a Python virtual environment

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

### 3. Install backend dependencies

```bash
pip install -r requirements.txt
```

### 4. Configure environment variables

Copy `.env.example` to `.env` and set the required values.

Important variables:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_FIT_API_URL`
- `ALLOW_ORIGINS`
- `SIZE_MODEL_ARTIFACT_PATH`

### 5. Train the machine learning model

```bash
python backend/ml/train_size_model.py
```

### 6. Run the backend API

```bash
uvicorn main:app --reload --port 8000
```

### 7. Run the frontend

```bash
npm run dev
```

Frontend URL: `http://localhost:5173`  
Backend URL: `http://localhost:8000`

## User Manual

### For General Users

1. Open the application in the browser.
2. Navigate to the home page and browse available products.
3. Open a product page to view product details and pricing.
4. Use the `Fit Assurance` page to receive a size recommendation.
5. Select gender, category, and fit preference.
6. Choose one of the measurement methods:
   - marker scan using a camera image
   - manual foot length and width entry
   - depth scan on supported devices
7. Review the measured values and generate the recommended shoe size.
8. Continue to matching products, add items to the cart, and proceed to checkout.
9. Sign in to save profile details, favourites, and measurement history.
10. Use the order status and feedback pages after purchase.

### For Administrators

1. Sign in using the admin account.
2. Open the admin area from `/admin`.
3. Use the dashboard to review orders, revenue, chats, and product activity.
4. Manage products, orders, users, FAQ entries, and customer chat messages.

## Key Routes

- `/` - Home page
- `/products` - Product listing
- `/product/:id` - Product details
- `/fit-assurance` - AI size recommendation page
- `/3d-view` - 3D product view
- `/checkout` - Checkout page
- `/profile` - User profile
- `/order-status` - Order tracking
- `/admin/*` - Administrative pages

## Supporting Documents

- `QA_CHECKLIST.md` for testing evidence
- `RISK_REGISTER.md` for project risks
- `CODE_SNAP_SEGMENTS.md` for code snapshot references

## Conclusion

ShoesX demonstrates how e-commerce, machine learning, and interactive web technologies can be integrated into a single academic project. The system is designed to support both customer-side shopping activities and administrator-side management tasks.
