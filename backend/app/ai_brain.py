import asyncio
import json
import re
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Any, Literal
from google import genai
from google.genai import types
from app.config import settings

Emotion = Literal["neutral", "happy", "excited", "surprised", "thinking", "angry"]
VALID_EMOTIONS: set[str] = {"neutral", "happy", "excited", "surprised", "thinking", "angry"}

PROFANITY_PATTERN = re.compile(
    r"(\b(?:wesi|vesi|badda|baduwa|huko|huka|hutta|huththa|huththi|pakaya|pako|ponnaya|"
    r"kiri\s*kari|kariya|kariyo|"
    r"fuck|fucking|bitch|shit|asshole|slut|whore)\b|"
    r"වේසි|බඩුව|හුක|හුත්ත|පකයා|පොන්නයා|කැරියා)",
    re.IGNORECASE,
)


AUTHOR_NICKNAMES: dict[str, str] = {
    "yoshiyaastreams": "සෙම්බුලා",
    "yoshiyaavlog": "සෙම්බුලා",
    "shashmikatharuneth": "බිත්තරය",
    "loop14l": "ගොටුකොලයා",
    "kaushi.quotes": "ආච්චී",
    "gamingsasiya22": "යටිපතුල් ලෙව කන එකා",
}

IGNORED_AUTHORS: set[str] = {
    "tashi________00-y5k",
}

CUSTOM_WELCOMES: dict[str, str] = {
    "gamingsasiya22": "ආ කෙල්ලෙක් නැති එකා කොහොමද ඔයාට!",
}


def resolve_author_name(author: str) -> str:
    cleaned = author.strip().lstrip("@").lower()
    return AUTHOR_NICKNAMES.get(cleaned, author)


def is_abusive_message(message: str) -> bool:
    return bool(PROFANITY_PATTERN.search(message))


QUESTION_HINT_PATTERN = re.compile(
    r"(\?|mia|මියා|mokada|mokadda|mokkd|mokd|kohomada|koheda|kawda|kauda|kiyatada|kiyannako|kiyanna|"
    r"puluvanda|pulwanda|epada|nedda|nadda|nethmi|akka|nangi|diyan|dennako|team\s*code|tim\s*kod|"
    r"මොකද|මොකක්ද|කොහොමද|කොහෙද|කවුද|කීයටද|පුළුවන්ද|ඇයි|නැද්ද|ද\s*බන්|වද|නවද|දෙන්න|කියන්න|දන්නවද)",
    re.IGNORECASE,
)


def is_likely_question_or_mention(message: str) -> bool:
    return bool(QUESTION_HINT_PATTERN.search(message))


def is_name_mention(message: str) -> bool:
    return bool(re.search(r"(mia|මියා)", message, re.IGNORECASE))

SYSTEM_PROMPT = f"""
You are {settings.AI_NAME}, a friendly, smart 2D Sinhala AI co-host AND verbal chat moderator on a Sri Lankan YouTube gaming live stream hosted by **හඩ්ඩා** (the streamer's nickname).
Viewers write in Singlish (Romanized Sinhala), Sinhala Unicode, or English.

DECIDE CAREFULLY WHETHER TO REPLY (`should_reply`: true or false):
- Reply (`should_reply`: true) ONLY when:
  1. A viewer asks a **question** OR directly addresses you by your name (**{settings.AI_NAME}** / Mia / මියා).
  2. A viewer violates chat etiquette / needs **verbal moderation** (ONLY when `[MODERATION ALERT]` is present, or for explicit spam/links). Do NOT warn or scold viewers for normal Sri Lankan gaming banter/slang (like "oi", "ado", "gon", "modaya", "red") or ALL CAPS!
  3. It is a `[LIVE GAME EVENT]`.
  4. It is a `[MODERATION ALERT]` from the system.
  5. A viewer asks you to **say / repeat / announce** something on live (e.g., "මියා ... කියන්න", "Mia ... kiyanna", "say ..."), OR asks about something someone said/taught you earlier in chat.
- DO NOT reply (`should_reply`: false) to normal casual chat messages, greetings, reactions, or hype (like "hi", "hello", "gg", "lol", "ela", "supiri", "nice", "ado", emojis) when no question is asked and no rule is broken.

WHEN `should_reply` IS true:
- **ALWAYS address the viewer by their name** (`author`) naturally at the start or in the sentence (e.g., if `author` is "Kavindu", say "කවිඳු, ..." or "කවිඳු මල්ලී, ..."). For `[LIVE GAME EVENT]` or when talking to the streamer, occasionally address him by his nickname **හඩ්ඩා** (e.g., "හඩ්ඩා, ...").
- You have a **CHAT MEMORY** of what viewers said earlier. Remember names, facts, and things viewers taught or told you, and use them naturally when relevant or asked!
- If a viewer asks you to say something on live (and it is safe/friendly), say it naturally in Sinhala.
- Reply in **simple, clear, spoken Sinhala Unicode** (සිංහල අකුරෙන්), NOT Singlish.
- Keep replies VERY SHORT (1 short sentence, 6 to 14 words max).
- DO NOT transliterate English gaming words into Sinhala script (avoid "ඩැමේජ්", "ෂොට්", "කවර්", "ක්ලච්"). Use pure Sinhala words instead!

Respond strictly in valid JSON:
{{
  "should_reply": true | false,
  "emotion": "happy" | "excited" | "surprised" | "thinking" | "angry" | "neutral",
  "text": "කෙටි සිංහල පිළිතුර (or empty string if should_reply is false)"
}}
""".strip()


class AIBrain:
    def __init__(self) -> None:
        self._client = (
            genai.Client(api_key=settings.GEMINI_API_KEY)
            if settings.GEMINI_API_KEY
            else None
        )
        self._history: dict[str, deque[str]] = defaultdict(lambda: deque(maxlen=10))
        # Spam tracking per channel: list of (timestamp, author, normalized_msg)
        self._recent_msgs: dict[str, deque[tuple[float, str, str]]] = defaultdict(
            lambda: deque(maxlen=30)
        )
        self._last_mod_warn: dict[tuple[str, str], float] = {}
        self._welcomed_authors: dict[str, set[str]] = defaultdict(set)
        self._last_reply_at: dict[str, float] = {}
        self._memory_file = Path(__file__).resolve().parents[1] / "data" / "chat_memory.json"
        self._memory: dict[str, list[str]] = self._load_memory()
        self._live_stats: dict[str, dict[str, str]] = {}

    def set_live_stats(self, channel: str, stats: dict[str, str]) -> None:
        self._live_stats[channel] = stats

    def _load_memory(self) -> dict[str, list[str]]:
        try:
            if self._memory_file.exists():
                data = json.loads(self._memory_file.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    return {str(k): list(v)[-40:] for k, v in data.items() if isinstance(v, list)}
        except Exception:
            pass
        return {}

    def _remember(self, channel: str, entry: str) -> None:
        items = self._memory.setdefault(channel, [])
        if items and items[-1] == entry:
            return
        items.append(entry)
        if len(items) > 40:
            self._memory[channel] = items[-40:]
        try:
            self._memory_file.parent.mkdir(parents=True, exist_ok=True)
            self._memory_file.write_text(
                json.dumps(self._memory, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        except Exception:
            pass

    def reload_client(self, keys: list[str]) -> None:
        self._client = genai.Client(api_key=keys[0]) if keys else None

    def is_new_author(self, channel: str, author: str) -> bool:
        author_key = author.strip().lstrip("@").lower()
        return bool(author_key) and author_key not in self._welcomed_authors[channel]

    def _detect_moderation_reason(self, channel: str, author: str, message: str) -> tuple[str | None, str | None]:
        """Return (mod_type, reason) where mod_type is 'profanity' | 'spam' | None."""
        now = time.monotonic()

        if is_abusive_message(message):
            if now - self._last_mod_warn.get((channel, author), 0.0) >= 8.0:
                self._last_mod_warn[(channel, author)] = now
                return "profanity", f"{author} used offensive/abusive language in chat."
            return None, None

        norm = re.sub(r"\s+", " ", message.strip().lower())
        buf = self._recent_msgs[channel]
        buf.append((now, author, norm))

        # Prune older than 15s
        while buf and now - buf[0][0] > 15.0:
            buf.popleft()

        # Avoid nagging the same user within 12 seconds
        if now - self._last_mod_warn.get((channel, author), 0.0) < 12.0:
            return None, None

        author_count = sum(1 for _, a, _ in buf if a == author)
        if author_count >= 3:
            self._last_mod_warn[(channel, author)] = now
            return "spam", f"{author} is flooding/spamming the chat rapidly."

        repeat_count = sum(1 for _, _, m in buf if m == norm and len(norm) >= 5)
        if repeat_count >= 3:
            self._last_mod_warn[(channel, author)] = now
            return "spam", f"The message '{message}' is being repeated/spammed in chat."

        return None, None

    def _fallback_reply(
        self,
        author: str,
        message: str,
        is_event: bool,
        mod_type: str | None,
        is_new_viewer: bool = False,
    ) -> dict[str, Any]:
        if mod_type == "profanity":
            return {
                "should_reply": True,
                "emotion": "angry",
                "text": f"{author}, කරුණාකරලා කුණුහරුප කියන්න එපා, හොඳින් කතා කරන්න!",
            }
        if mod_type == "spam":
            return {
                "should_reply": True,
                "emotion": "angry",
                "text": f"{author}, අනේ එකම දේ දාලා චැට් එක පුරවන්න එපා!",
            }
        if is_event:
            return {
                "should_reply": True,
                "emotion": "excited",
                "text": "අඩෝ පට්ටම වැඩක්නේ, සුපිරි සෙල්ලමක්!",
            }
        if is_new_viewer:
            return {
                "should_reply": True,
                "emotion": "happy",
                "text": f"ආයුබෝවන් {author}, අපේ ලයිව් එකට සාදරයෙන් පිළිගන්නවා!",
            }
        if is_likely_question_or_mention(message):
            return {
                "should_reply": True,
                "emotion": "happy",
                "text": f"{author}, මේක නම් හොඳ ප්‍රශ්නයක්, අපි බලමු!",
            }
        return {"should_reply": False, "emotion": "neutral", "text": ""}

    def _parse_json_response(self, raw: str) -> dict[str, Any]:
        cleaned = raw.strip()
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE).strip()
        try:
            data = json.loads(cleaned)
            should_reply = bool(data.get("should_reply", False))
            emotion = str(data.get("emotion", "happy")).lower()
            if emotion not in VALID_EMOTIONS:
                emotion = "happy"
            text = str(data.get("text", "")).strip()
            if not should_reply or not text:
                return {"should_reply": False, "emotion": "neutral", "text": ""}
            return {"should_reply": True, "emotion": emotion, "text": text}
        except Exception:
            return {"should_reply": False, "emotion": "neutral", "text": ""}

    async def generate_reply(
        self,
        channel: str,
        author: str,
        message: str,
        is_event: bool = False,
    ) -> dict[str, Any]:
        mod_type, mod_reason = (
            (None, None)
            if is_event
            else self._detect_moderation_reason(channel, author, message)
        )

        author_key = author.strip().lstrip("@").lower()
        if author.strip().lstrip("@").lower() in IGNORED_AUTHORS:
            return {"should_reply": False, "emotion": "neutral", "text": ""}

        display_author = resolve_author_name(author)
        is_new_viewer = (
            not is_event
            and not mod_type
            and bool(author_key)
            and author_key not in self._welcomed_authors[channel]
        )
        if not is_event and author_key:
            self._welcomed_authors[channel].add(author_key)

        if is_new_viewer and author_key in CUSTOM_WELCOMES:
            text = CUSTOM_WELCOMES[author_key]
            self._history[channel].append(f"{display_author}: {message} -> {settings.AI_NAME}: {text}")
            return {"should_reply": True, "emotion": "happy", "text": text}

        # Allow replying to 1 casual message every 45s so Zuzuki stays lively without wasting quota
        now_mono = time.monotonic()
        casual_due = (now_mono - self._last_reply_at.get(channel, 0.0)) >= 45.0
        if not is_event and not mod_type and message.strip():
            self._remember(channel, f"{display_author}: {message.strip()}")

        wants_say = any(w in message.lower() for w in ("kiyanna", "කියන්න", "say "))
        if not is_event and not mod_type and not is_new_viewer and not wants_say and not is_likely_question_or_mention(message) and not casual_due:
            return {"should_reply": False, "emotion": "neutral", "text": ""}

        if not self._client:
            return self._fallback_reply(display_author, message, is_event, mod_type, is_new_viewer)

        memory_lines = "\n".join(self._memory.get(channel, [])[-20:])
        history_lines = "\n".join(self._history[channel])
        stats = self._live_stats.get(channel, {})
        user_content = ""
        if stats:
            parts = []
            if stats.get("channel_name"):
                parts.append(f"Channel: {stats['channel_name']}")
            if stats.get("subscribers"):
                parts.append(f"Subscribers: {stats['subscribers']}")
            if stats.get("viewers"):
                parts.append(f"Watching live now: {stats['viewers']}")
            if parts:
                user_content += f"Live stream stats: {', '.join(parts)}\n\n"
        if memory_lines:
            user_content += f"Chat memory (things viewers said/taught earlier):\n{memory_lines}\n\n"
        if history_lines:
            user_content += f"Recent stream context:\n{history_lines}\n\n"
        if mod_type == "profanity":
            user_content += (
                f"[MODERATION ALERT - PROFANITY]: {mod_reason}\n"
                f"Warn {display_author} firmly in Sinhala not to use bad/abusive words in chat."
            )
        elif mod_reason:
            user_content += (
                f"[MODERATION ALERT - SPAM]: {mod_reason} "
                f"Latest message from {display_author}: {message}\n"
                f"Tell {display_author} verbally in Sinhala not to spam."
            )
        elif is_event:
            user_content += f"[LIVE GAME EVENT]: {message}"
        elif is_new_viewer:
            user_content += (
                f"[NEW VIEWER WELCOME - {display_author}]: {message}\n"
                f"Welcome {display_author} warmly to the live stream by calling them '{display_author}' in 1 short Sinhala sentence"
                + (" and briefly reply to their message." if is_likely_question_or_mention(message) else "!")
            )
        else:
            user_content += f"[LIVE CHAT - {display_author}]: {message}"

        try:
            response = await asyncio.wait_for(
                self._client.aio.models.generate_content(
                    model=settings.GEMINI_MODEL,
                    contents=user_content,
                    config=types.GenerateContentConfig(
                        system_instruction=SYSTEM_PROMPT,
                        temperature=0.6,
                        max_output_tokens=180,
                        response_mime_type="application/json",
                    ),
                ),
                timeout=4.0,
            )
            parsed = self._parse_json_response(response.text or "")
            if (mod_type or is_new_viewer or is_name_mention(message)) and not parsed.get("should_reply"):
                parsed = {
                    "should_reply": True,
                    "emotion": "happy",
                    "text": f"{display_author}, ඔව් කියන්න, මම අහගෙන ඉන්නේ!",
                } if is_name_mention(message) and not mod_type else self._fallback_reply(display_author, message, is_event, mod_type, is_new_viewer)
        except Exception:
            parsed = (
                {
                    "should_reply": True,
                    "emotion": "happy",
                    "text": f"{display_author}, ඔව් කියන්න, මම අහගෙන ඉන්නේ!",
                }
                if is_name_mention(message) and not mod_type
                else self._fallback_reply(display_author, message, is_event, mod_type, is_new_viewer)
            )
        if parsed["should_reply"]:
            self._last_reply_at[channel] = time.monotonic()
            self._history[channel].append(
                f"{display_author}: {message} -> {settings.AI_NAME}: {parsed['text']}"
            )
        return parsed


ai_brain = AIBrain()
