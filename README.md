# THIRAN 2027 – Sudoku Competition Management & Evaluation System

A full-stack competition management platform built for **Sri Eshwar College of Engineering (SECE)** as part of **THIRAN 2027**.

## Features

- **Theme System**: Dark Mode (deep navy/charcoal) & Light Mode (clean white/slate) saved in `localStorage`, defaulting to system preference.
- **Admin Dashboard**: Collapsible, responsive sidebar with 11 sections, KPI cards, Recharts analytics (Round-wise Performance & Correct vs Incorrect breakdown), and recent scanning activity.
- **Algorithmic Sudoku Generator & Validator**:
  - **Round 1 (Easy)**: Target 150 unique 9×9 puzzles (38–44 clues).
  - **Round 2 (Medium)**: Target 100 unique 9×9 puzzles (28–34 clues).
  - Guarantees a single unique solution (`countSolutions(puzzle, 2) === 1`) and deduplicates via SHA-256 hash.
  - Answer keys are stored privately in `answer_keys` and never exposed in participant-facing APIs or PDFs.
- **Printable A4 Question Papers**: Generates crisp black-and-white A4 PDFs with large 16mm Sudoku cells, participant detail fields, instructions, and a unique QR code encoding `{ questionId, round }`.
- **Camera & Image Answer Sheet Scanner + OCR**:
  - Live Browser Camera API capture or image upload.
  - Interactive straightening (rotation) & contrast enhancement.
  - Tesseract.js OCR for header metadata and 9×9 digit recognition with per-cell confidence scoring.
  - Highlights low-confidence cells in amber and blocks automatic finalization until verified by the coordinator.
- **Automatic Evaluation & Leaderboard**:
  - Configurable scoring (`1` mark per correct cell, `81` max by default) and duplicate submission prevention.
  - Sorted leaderboard (highest score, then reliably captured completion time, plus manual tie-break resolution).
  - Excel (`.xlsx`) and PDF report exports, plus full audit logs.

## Running Locally

### 1. Backend (`server/`)
```bash
cd server
# Set ADMIN_EMAIL and ADMIN_PASSWORD (min 8 chars) in server/.env before first startup.
# Optional: Add your MongoDB Atlas connection string to server/.env (MONGODB_URI=...)
# Without MONGODB_URI in development, the server uses a local persistent JSON store at server/data/store.json
npm start
```
Server runs on `http://localhost:5000`.

### 2. Frontend (`client/`)
```bash
cd client
npm run dev
```
Frontend runs on `http://localhost:5173`.

## Tests
- Sudoku Generator & Validator unit tests: `cd server && npm test`
- Backend API integration tests: `cd server && node tests/api.integration.test.js`
