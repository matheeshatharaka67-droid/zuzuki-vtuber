import asyncio
import base64
import datetime
import io
import json
import logging
import os
import re
import threading
import time
import wave
from pathlib import Path
from google import genai
from google.genai import types
from gtts import gTTS
from huggingface_hub import hf_hub_download
from piper.voice import PiperVoice
from app.config import settings

logger = logging.getLogger(__name__)

_tts_clients = [genai.Client(api_key=k) for k in settings.GEMINI_API_KEYS]


def reload_tts_clients(keys: list[str]) -> None:
    global _tts_clients
    _tts_clients = [genai.Client(api_key=k) for k in keys]
    _exhausted_until.clear()
    _slot_used.clear()
    _save_usage()

GEMINI_TTS_MODELS = [
    settings.GEMINI_TTS_MODEL,
    "gemini-3.8-flash-tts",
    "gemini-3.1-flash-tts-preview",
    "gemini-2.5-flash-preview-tts",
]

_exhausted_until: dict[tuple[int, str], float] = {}
_slot_used: dict[str, int] = {}
_USAGE_FILE = Path(os.getenv("ZUZUKI_ENV_FILE", Path(__file__).resolve().parent.parent / ".env")).parent / "tts_usage.json"


def _google_quota_day() -> str:
    # Google Gemini Free Tier quotas reset at 00:00 PST (UTC-8 = 1:30 PM Sri Lanka time)
    pst = datetime.timezone(datetime.timedelta(hours=-8))
    return datetime.datetime.now(pst).date().isoformat()


def _next_google_reset_ts() -> float:
    pst = datetime.timezone(datetime.timedelta(hours=-8))
    now_pst = datetime.datetime.now(pst)
    next_mid = datetime.datetime.combine(
        now_pst.date() + datetime.timedelta(days=1),
        datetime.time.min,
        tzinfo=pst,
    )
    return next_mid.timestamp()


def _load_usage() -> tuple[str, int]:
    today = _google_quota_day()
    try:
        if _USAGE_FILE.exists():
            data = json.loads(_USAGE_FILE.read_text(encoding="utf-8"))
            if data.get("day") == today:
                now_ts = time.time()
                for sk, until_ts in (data.get("exhausted") or {}).items():
                    if ":" in sk and float(until_ts) > now_ts:
                        k_str, m_name = sk.split(":", 1)
                        _exhausted_until[(int(k_str), m_name)] = float(until_ts)
                for sk, cnt in (data.get("slot_used") or {}).items():
                    _slot_used[sk] = max(0, int(cnt))
                return today, max(0, int(data.get("used", 0)))
    except Exception:
        pass
    return today, 0


def _save_usage() -> None:
    try:
        now_ts = time.time()
        _USAGE_FILE.parent.mkdir(parents=True, exist_ok=True)
        _USAGE_FILE.write_text(
            json.dumps(
                {
                    "day": _usage_day,
                    "used": _gemini_tts_used_today,
                    "exhausted": {
                        f"{k}:{m}": ts
                        for (k, m), ts in _exhausted_until.items()
                        if ts > now_ts
                    },
                    "slot_used": _slot_used,
                }
            ),
            encoding="utf-8",
        )
    except Exception as exc:
        logger.warning("Could not save TTS usage: %s", exc)


_usage_day, _gemini_tts_used_today = _load_usage()


def _reset_daily_if_needed() -> None:
    global _usage_day, _gemini_tts_used_today
    today = _google_quota_day()
    if today != _usage_day:
        _usage_day = today
        _gemini_tts_used_today = 0
        _exhausted_until.clear()
        _slot_used.clear()
        _save_usage()


def get_tts_quota_status() -> dict:
    _reset_daily_if_needed()
    now_ts = time.time()
    raw_limit = len(_tts_clients) * len(GEMINI_TTS_MODELS) * 10
    limit = settings.TTS_DAILY_LIMIT if settings.TTS_DAILY_LIMIT > 0 else raw_limit
    slot_remaining = sum(
        max(0, 10 - _slot_used.get(f"{k}:{m}", 0))
        for k in range(len(_tts_clients))
        for m in GEMINI_TTS_MODELS
        if now_ts >= _exhausted_until.get((k, m), 0.0)
    )
    remaining = min(slot_remaining, max(0, limit - _gemini_tts_used_today))
    return {
        "used": _gemini_tts_used_today,
        "limit": limit,
        "remaining": remaining,
        "keys_count": len(_tts_clients),
        "provider": settings.TTS_PROVIDER,
    }

# Lazy-loaded Offline Piper Sinhala Neural TTS (intellisr/sinhala-tts-piper-v1)
_piper_lock = threading.Lock()
_piper_voice: PiperVoice | None = None


def _get_piper() -> PiperVoice:
    global _piper_voice
    if _piper_voice is None:
        with _piper_lock:
            if _piper_voice is None:
                logger.info("Loading chan4lk/piper-tts-sinhala female Sinhala voice...")
                model_path = hf_hub_download("chan4lk/piper-tts-sinhala", "si_LK-sinhala-medium.onnx")
                config_path = hf_hub_download("chan4lk/piper-tts-sinhala", "si_LK-sinhala-medium.onnx.json")
                _piper_voice = PiperVoice.load(model_path, config_path)
                logger.info("Piper Sinhala female voice loaded.")
    return _piper_voice


def _piper_sync(text: str) -> bytes:
    voice = _get_piper()
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        voice.synthesize_wav(text, wf)
    return buf.getvalue()


def _clean_text_for_tts(text: str) -> str:
    cleaned = re.sub(r"[^\u0D80-\u0DFFa-zA-Z0-9\s.,!?]", " ", text)
    return re.sub(r"\s+", " ", cleaned).strip()


def _pcm_to_wav_bytes(pcm_data: bytes, mime: str) -> bytes:
    if pcm_data[:4] == b"RIFF":
        return pcm_data
    rate_match = re.search(r"rate=(\d+)", mime)
    chan_match = re.search(r"channels=(\d+)", mime)
    sample_rate = int(rate_match.group(1)) if rate_match else 24000
    channels = int(chan_match.group(1)) if chan_match else 1
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_data)
    return buf.getvalue()


def _gtts_sync(text: str) -> bytes:
    buf = io.BytesIO()
    tts = gTTS(text=text, lang="si", slow=False)
    tts.write_to_fp(buf)
    return buf.getvalue()


async def synthesize_speech_base64(text: str) -> tuple[str, str]:
    """Convert Sinhala text into audio using Piper Neural TTS (or Gemini TTS) with gTTS fallback."""
    global _gemini_tts_used_today
    _reset_daily_if_needed()
    tts_text = _clean_text_for_tts(text) or text
    now = time.time()

    if settings.TTS_PROVIDER == "gemini":
        for key_idx, client in enumerate(_tts_clients):
            seen: set[str] = set()
            for model_name in GEMINI_TTS_MODELS:
                if model_name in seen:
                    continue
                seen.add(model_name)
                if now < _exhausted_until.get((key_idx, model_name), 0.0):
                    continue
                try:
                    response = await asyncio.wait_for(
                        client.aio.models.generate_content(
                            model=model_name,
                            contents=tts_text,
                            config=types.GenerateContentConfig(
                                response_modalities=["AUDIO"],
                                speech_config=types.SpeechConfig(
                                    voice_config=types.VoiceConfig(
                                        prebuilt_voice_config=types.PrebuiltVoiceConfig(
                                            voice_name=settings.GEMINI_TTS_VOICE
                                        )
                                    )
                                ),
                            ),
                        ),
                        timeout=12.0,
                    )
                    part = response.candidates[0].content.parts[0].inline_data
                    if part and part.data:
                        _gemini_tts_used_today += 1
                        sk = f"{key_idx}:{model_name}"
                        _slot_used[sk] = _slot_used.get(sk, 0) + 1
                        _save_usage()
                        mime = part.mime_type or "audio/wav"
                        audio_bytes = part.data
                        if "l16" in mime.lower() or "pcm" in mime.lower() or audio_bytes[:4] != b"RIFF":
                            audio_bytes = _pcm_to_wav_bytes(audio_bytes, mime)
                            mime = "audio/wav"
                        return base64.b64encode(audio_bytes).decode("ascii"), mime
                except Exception as exc:
                    err_str = str(exc) or type(exc).__name__
                    if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str:
                        is_daily = "PerDay" in err_str or "per day" in err_str.lower()
                        _exhausted_until[(key_idx, model_name)] = (
                            _next_google_reset_ts() if is_daily else now + 65.0
                        )
                        if is_daily:
                            _save_usage()
                    logger.warning("Gemini TTS key#%d %s failed (%s)", key_idx, model_name, err_str)

    # Offline Piper Sinhala Neural TTS (100% Free, Unlimited, Fast)
    try:
        audio_bytes = await asyncio.to_thread(_piper_sync, tts_text)
        if audio_bytes:
            return base64.b64encode(audio_bytes).decode("ascii"), "audio/wav"
    except Exception as exc:
        logger.warning("Piper TTS failed (%s), falling back to gTTS", exc)

    try:
        audio_bytes = await asyncio.to_thread(_gtts_sync, tts_text)
        return base64.b64encode(audio_bytes).decode("ascii"), "audio/mpeg"
    except Exception as exc:
        logger.exception("gTTS fallback also failed: %s", exc)
        return "", "audio/mpeg"
