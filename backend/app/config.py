import os
from dotenv import load_dotenv

_custom_env = os.getenv("ZUZUKI_ENV_FILE")
if _custom_env and os.path.isfile(_custom_env):
    load_dotenv(_custom_env, override=True)
else:
    load_dotenv()


class Settings:
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "").strip()
    GEMINI_API_KEYS: list[str] = [
        k.strip()
        for k in os.getenv("GEMINI_API_KEYS", "").split(",")
        if k.strip()
    ] or ([os.getenv("GEMINI_API_KEY", "").strip()] if os.getenv("GEMINI_API_KEY", "").strip() else [])
    GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    GEMINI_TTS_MODEL: str = os.getenv("GEMINI_TTS_MODEL", "gemini-3.8-flash-lite-tts")
    GEMINI_TTS_VOICE: str = os.getenv("GEMINI_TTS_VOICE", "Aoede")
    TTS_VOICE: str = os.getenv("TTS_VOICE", "si-LK-ThiliniNeural")
    TTS_PROVIDER: str = os.getenv("TTS_PROVIDER", "mms")  # "mms" (offline neural) or "gemini"
    TTS_RATE: str = os.getenv("TTS_RATE", "+8%")
    TTS_PITCH: str = os.getenv("TTS_PITCH", "+10Hz")
    TTS_DAILY_LIMIT: int = int(os.getenv("TTS_DAILY_LIMIT", "0") or "0")
    AI_NAME: str = os.getenv("AI_NAME", "Zuzuki")


settings = Settings()
