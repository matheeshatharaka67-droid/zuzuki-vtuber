import asyncio
import logging
import re
import urllib.request
from typing import Awaitable, Callable
import pytchat
from app.ai_brain import ai_brain, is_abusive_message, is_likely_question_or_mention

logger = logging.getLogger(__name__)

ChatCallback = Callable[[str, str, str], Awaitable[None]]


def extract_youtube_video_id(raw: str) -> str:
    """Extract a YouTube video ID from a full URL or return the raw ID."""
    value = raw.strip()
    match = re.search(
        r"(?:v=|youtu\.be/|youtube\.com/live/|youtube\.com/embed/)([A-Za-z0-9_-]{11})",
        value,
    )
    return match.group(1) if match else value


class YouTubeChatManager:
    """Manages background pytchat listeners per streamer channel."""

    def __init__(self) -> None:
        self._tasks: dict[str, asyncio.Task] = {}
        self._stop_flags: dict[str, bool] = {}

    def _fetch_youtube_stats_sync(self, video_id: str) -> dict[str, str]:
        stats: dict[str, str] = {}
        try:
            url = f"https://www.youtube.com/watch?v={video_id}"
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"},
            )
            with urllib.request.urlopen(req, timeout=8) as resp:
                html = resp.read().decode("utf-8", errors="ignore")
            m_name = re.search(r'"ownerChannelName":"([^"]+)"', html)
            if m_name:
                stats["channel_name"] = m_name.group(1)
            m_sub = re.search(
                r'"subscriberCountText":\{"accessibility":\{"accessibilityData":\{"label":"([^"]+)"',
                html,
            ) or re.search(r'"subscriberCountText":\{"simpleText":"([^"]+)"', html)
            if m_sub:
                stats["subscribers"] = m_sub.group(1)
            m_view = re.search(
                r'"viewCount":\{"runs":\[\{"text":"([^"]+)"', html
            ) or re.search(r'"isLive":true.*?"text":"([\d,]+)\s+watching"', html)
            if m_view:
                stats["viewers"] = m_view.group(1)
        except Exception as exc:
            logger.debug("Failed to fetch YouTube stats for %s: %s", video_id, exc)
        return stats

    def is_running(self, channel: str) -> bool:
        task = self._tasks.get(channel)
        return task is not None and not task.done()

    async def start(
        self,
        channel: str,
        video_id: str,
        on_message: ChatCallback,
        cooldown_seconds: float = 4.0,
    ) -> str:
        clean_id = extract_youtube_video_id(video_id)
        await self.stop(channel)
        self._stop_flags[channel] = False
        self._tasks[channel] = asyncio.create_task(
            self._listen_loop(channel, clean_id, on_message, cooldown_seconds)
        )
        return clean_id

    async def stop(self, channel: str) -> None:
        self._stop_flags[channel] = True
        task = self._tasks.pop(channel, None)
        if task and not task.done():
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass

    async def _listen_loop(
        self,
        channel: str,
        video_id: str,
        on_message: ChatCallback,
        cooldown_seconds: float,
    ) -> None:
        last_processed = 0.0
        last_stats_fetch = 0.0
        while not self._stop_flags.get(channel, False):
            try:
                now_loop = asyncio.get_event_loop().time()
                if now_loop - last_stats_fetch >= 30.0:
                    last_stats_fetch = now_loop
                    stats = await asyncio.to_thread(self._fetch_youtube_stats_sync, video_id)
                    if stats:
                        ai_brain.set_live_stats(channel, stats)
                chat = await asyncio.to_thread(
                    pytchat.create, video_id=video_id, interruptable=False
                )
                while chat.is_alive() and not self._stop_flags.get(channel, False):
                    now_inner = asyncio.get_event_loop().time()
                    if now_inner - last_stats_fetch >= 30.0:
                        last_stats_fetch = now_inner
                        stats = await asyncio.to_thread(self._fetch_youtube_stats_sync, video_id)
                        if stats:
                            ai_brain.set_live_stats(channel, stats)
                    items = await asyncio.to_thread(lambda: list(chat.get().sync_items()))
                    # Process at most the latest 4 items in a batch to avoid backlog lag
                    for item in items[-4:]:
                        now = asyncio.get_event_loop().time()
                        msg = (item.message or "").strip()
                        if not msg:
                            continue
                        # Bypass cooldown for new viewers, abusive messages, and questions so welcomes are never skipped
                        if (
                            ai_brain.is_new_author(channel, item.author.name)
                            or is_abusive_message(msg)
                            or is_likely_question_or_mention(msg)
                            or (now - last_processed >= cooldown_seconds)
                        ):
                            last_processed = now
                            logger.info("[YT %s] %s: %s", channel, item.author.name, msg)
                            asyncio.create_task(on_message(channel, item.author.name, msg))
                    now_idle = asyncio.get_event_loop().time()
                    if last_processed > 0 and (now_idle - last_processed >= 90.0):
                        last_processed = now_idle
                        asyncio.create_task(
                            on_message(
                                channel,
                                "Stream",
                                "Chat has been quiet for a bit, say a short friendly Sinhala line to engage viewers!",
                            )
                        )
                    await asyncio.sleep(0.25)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("YouTube chat listener error for %s (%s), reconnecting in 3s...", channel, exc)
            if not self._stop_flags.get(channel, False):
                await asyncio.sleep(3.0)


yt_chat_manager = YouTubeChatManager()
