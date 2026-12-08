# Nethmi - Sinhala 2D AI VTuber (YouTube Live + OBS Overlay)

Sinhala-speaking 2D Digital Girl co-host for YouTube Gaming Live streams.
Designed to be hosted on your server (with Docker) and added to any streamer's **OBS Studio** as a **Browser Source** — so updates you deploy apply automatically to every streamer without them installing anything.

## Quick Start (Docker)

1. Copy `.env.example` to `.env` and add your `GEMINI_API_KEY`:
   ```bash
   cp .env.example .env
   ```
   *(If `GEMINI_API_KEY` is left empty, it runs in fallback demo mode so you can still test Sinhala TTS & lip-sync).*

2. Start with Docker Compose:
   ```bash
   docker compose up --build
   ```

3. Open the Control Dashboard:
   - `http://localhost:5173`

4. Add to **OBS Studio** (on the streamer's PC):
   - Add **Browser Source**
   - URL: `http://localhost:5173/?mode=overlay&channel=demo` (or your server domain when hosted)
   - Width: `500`, Height: `550`

## Local Development (Without Docker)

### Backend
```bash
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```
