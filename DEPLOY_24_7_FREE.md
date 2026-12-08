# Zuzuki 24/7 Free Cloud Deploy Guide (ඔයාගේ PC එක Off වුණත් වැඩ කරන්න)

ඔයාගේ PC එක off කළත් අනිත් streamer ට 24/7 වැඩ කරන්න **Hugging Face Spaces (100% Free, 16GB RAM, Card ඕන නෑ)** වල deploy කරන විදිහ:

## Step 1: Hugging Face Space එකක් හදන්න
1. https://huggingface.co/new-space වලට යන්න (Free account එකක් හදන්න — Card ඉල්ලන්නේ නෑ).
2. **Space name:** `zuzuki-vtuber` (කැමති නමක්).
3. **Select the Space SDK:** **Docker** → **Blank** තෝරන්න.
4. **Space hardware:** **CPU basic (16GB RAM, 2 vCPU) - Free** තියෙන්න දෙන්න.
5. **Create Space** click කරන්න.

## Step 2: API Keys (Secrets) දාන්න
1. ඔයාගේ Space එකේ **Settings → Variables and secrets → New secret** click කරන්න.
2. මේවා add කරන්න:
   - Name: `GEMINI_API_KEYS`
   - Value: `ඔයාගේ_key1,ඔයාගේ_key2`
   - (Optional Variables): `AI_NAME` = `Zuzuki`, `TTS_PROVIDER` = `gemini` (හෝ unlimited offline සඳහා `piper`)

## Step 3: Code එක Upload / Push කරන්න
`ai-vtuber-sinhala` folder එකේ තියෙන files (`Dockerfile`, `backend/`, `frontend/`) Hugging Face Space git repo එකට push කරන්න (නැත්නම් Space එකේ **Files → Add file → Upload files** වලින් upload කරන්න).
*(වැදගත්: `.env` file එක upload කරන්න එපා — API keys Step 2 එකේ Secrets වලට දැම්මා!).*

## Step 4: Streamer ට Link එක දෙන්න
Build ඉවර වුණාම ඔයාට 24/7 public URL එකක් ලැබෙනවා:
- **Dashboard:** `https://YOUR-USERNAME-zuzuki-vtuber.hf.space`
- **OBS Browser Source URL:** `https://YOUR-USERNAME-zuzuki-vtuber.hf.space/?mode=overlay&channel=demo`

මේ link එක streamer ගේ OBS Studio එකේ Browser Source එකට දුන්නම, **ඔයාගේ PC එක off කළත් 24/7 වැඩ කරනවා**, සහ ඔයා Space එක update කළ ගමන් එහෙන් auto update වෙනවා!
