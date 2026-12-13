import React, { useEffect, useMemo, useRef, useState } from "react";
import { Avatar3D, Emotion } from "./Avatar3D";

interface SpeakPayload {
  type: "speak";
  channel: string;
  ai_name: string;
  author: string;
  question: string;
  is_event: boolean;
  is_singing?: boolean;
  emotion: Emotion;
  text: string;
  audio_base64: string;
  audio_mime_type?: string;
  tts_quota?: { used: number; limit: number; remaining: number };
}

const API_BASE = import.meta.env.VITE_API_URL || window.location.origin;
const WS_BASE = API_BASE.replace(/^http/, "ws");

const COMMON_PAUSE_ANIMATIONS = [
  "/animations/model (6).glb",
  "/animations/model (8).glb",
  "/animations/model (10).glb",
  "/animations/model (12).glb",
];
const RARE_PAUSE_ANIMATIONS = [
  "/animations/model (5).glb",
  "/animations/model (9).glb",
];

function pickRandomPauseAnim(prev: string, pausesSinceRare: number): { url: string; resetRare: boolean } {
  const allowRare = pausesSinceRare >= 4 && Math.random() < 0.15;
  const pool = allowRare ? RARE_PAUSE_ANIMATIONS : COMMON_PAUSE_ANIMATIONS;
  const others = pool.filter((u) => u !== prev);
  const list = others.length > 0 ? others : pool;
  return {
    url: list[Math.floor(Math.random() * list.length)],
    resetRare: allowRare,
  };
}

export default function App() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const isOverlay = params.get("mode") === "overlay";
  const walkActive = isOverlay && params.get("walk") === "1";
  const initialChannel = params.get("channel") || "demo";

  const [channel, setChannel] = useState(initialChannel);
  const [connected, setConnected] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [pauseAnimUrl, setPauseAnimUrl] = useState<string>(COMMON_PAUSE_ANIMATIONS[0]);
  const [volume, setVolume] = useState<number>(1.0);
  const [vrmUrl, setVrmUrl] = useState<string>("/avatar.vrm");
  const [mouthOpen, setMouthOpen] = useState(0);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isSinging, setIsSinging] = useState(false);
  const [emotion, setEmotion] = useState<Emotion>("happy");
  const [subtitle, setSubtitle] = useState<string>("");
  const [viewerQuestion, setViewerQuestion] = useState<string>("");
  const [viewerAuthor, setViewerAuthor] = useState<string>("");

  // Dashboard form state
  const [simAuthor, setSimAuthor] = useState("Kavindu");
  const [simMessage, setSimMessage] = useState("akka me boss wa gahanna ba wage, mokada karanne?");
  const [ytVideoId, setYtVideoId] = useState("");
  const [directText, setDirectText] = useState("");
  const [directEmotion, setDirectEmotion] = useState<Emotion>("happy");
  const [songFile, setSongFile] = useState<File | null>(null);
  const [apiKeysInput, setApiKeysInput] = useState("");
  const [tunnelBaseUrl, setTunnelBaseUrl] = useState<string>(() => {
    try {
      return localStorage.getItem("zuzuki_tunnel_url") || "";
    } catch {
      return "";
    }
  });
  const [ttsQuota, setTtsQuota] = useState<{ used: number; limit: number; remaining: number } | null>(null);
  const [statusNote, setStatusNote] = useState("");
  const [busy, setBusy] = useState(false);

  const queueRef = useRef<SpeakPayload[]>([]);
  const playingRef = useRef(false);
  const walkWrapperRef = useRef<HTMLDivElement | null>(null);
  const walkStateRef = useRef({
    x: 16,
    dir: 1 as 1 | -1,
    lastTs: 0,
    pausesSinceRare: 0,
    stopAtMid: Math.random() < 0.4,
    lastYaw: Math.PI / 2,
    phase: "walk" as "walk" | "middle_pause",
    pauseUntil: 0,
    midTriggered: false,
    lastAlt: false,
  });
  const [facingYaw, setFacingYaw] = useState<number>(Math.PI / 2);
  const [useAltAnim, setUseAltAnim] = useState<boolean>(false);

  useEffect(() => {
    if (!isOverlay || walkActive) return;
    if (isSpeaking) {
      setPauseAnimUrl("/animations/model (6).glb");
      return;
    }
    let pausesSinceRare = 0;
    const scheduleNext = () => {
      const delay = 7000 + Math.random() * 9000;
      return window.setTimeout(() => {
        pausesSinceRare += 1;
        setPauseAnimUrl((prev) => {
          const picked = pickRandomPauseAnim(prev, pausesSinceRare);
          if (picked.resetRare) pausesSinceRare = 0;
          return picked.url;
        });
        timerId = scheduleNext();
      }, delay);
    };
    let timerId = scheduleNext();
    return () => window.clearTimeout(timerId);
  }, [isOverlay, walkActive, isSpeaking]);

  useEffect(() => {
    if (!walkActive) return;
    let rafId = 0;
    const step = (ts: number) => {
      const st = walkStateRef.current;
      if (!st.lastTs) st.lastTs = ts;
      const dt = Math.min(0.05, (ts - st.lastTs) / 1000);
      st.lastTs = ts;

      const maxX = Math.max(16, window.innerWidth - 251);
      const midX = (16 + maxX) / 2;
      let nextYaw = st.lastYaw;
      let nextAlt = st.lastAlt;

      if (isSpeaking) {
        nextYaw = 0;
        nextAlt = true;
      } else if (st.phase === "middle_pause") {
        nextYaw = 0;
        nextAlt = true;
        if (ts >= st.pauseUntil) {
          // 55% chance to stay in place and do another standing animation (walk less)
          if (Math.random() < 0.55) {
            st.pauseUntil = ts + 5000 + Math.random() * 8000;
            st.pausesSinceRare += 1;
            setPauseAnimUrl((prev) => {
              const picked = pickRandomPauseAnim(prev, st.pausesSinceRare);
              if (picked.resetRare) st.pausesSinceRare = 0;
              return picked.url;
            });
          } else {
            st.phase = "walk";
            st.stopAtMid = Math.random() < 0.4;
            nextAlt = false;
            nextYaw = st.dir === 1 ? Math.PI / 2 : -Math.PI / 2;
          }
        }
      } else {
        nextAlt = false;
        const prevX = st.x;
        st.x += st.dir * 115 * dt;
        const crossedMid =
          st.stopAtMid &&
          !st.midTriggered &&
          ((st.dir === 1 && prevX < midX && st.x >= midX) ||
            (st.dir === -1 && prevX > midX && st.x <= midX));
        if (crossedMid) {
          st.x = midX;
          st.midTriggered = true;
          st.phase = "middle_pause";
          st.pauseUntil = ts + 5000 + Math.random() * 9000;
          nextYaw = 0;
          nextAlt = true;
        } else {
          if (st.x >= maxX) {
            st.x = maxX;
            st.dir = -1;
            st.midTriggered = false;
            st.phase = "middle_pause";
            st.pauseUntil = ts + 6000 + Math.random() * 10000;
            nextYaw = 0;
            nextAlt = true;
          } else if (st.x <= 16) {
            st.x = 16;
            st.dir = 1;
            st.midTriggered = false;
            st.phase = "middle_pause";
            st.pauseUntil = ts + 6000 + Math.random() * 10000;
            nextYaw = 0;
            nextAlt = true;
          } else {
            nextYaw = st.dir === 1 ? Math.PI / 2 : -Math.PI / 2;
          }
        }
      }

      if (nextYaw !== st.lastYaw) {
        st.lastYaw = nextYaw;
        setFacingYaw(nextYaw);
      }
      if (nextAlt !== st.lastAlt) {
        st.lastAlt = nextAlt;
        if (nextAlt) {
          if (isSpeaking) {
            setPauseAnimUrl("/animations/model (6).glb");
          } else {
            st.pausesSinceRare += 1;
            setPauseAnimUrl((prev) => {
              const picked = pickRandomPauseAnim(prev, st.pausesSinceRare);
              if (picked.resetRare) st.pausesSinceRare = 0;
              return picked.url;
            });
          }
        }
        setUseAltAnim(nextAlt);
      }

      if (walkWrapperRef.current) {
        walkWrapperRef.current.style.transform = `translate3d(${st.x.toFixed(1)}px, 0, 0)`;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [walkActive, isSpeaking]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const volumeRef = useRef<number>(1.0);
  const gainNodeRef = useRef<GainNode | null>(null);

  const applyVolumeLocally = (vol: number) => {
    const clamped = Math.max(0, Math.min(2, vol));
    setVolume(clamped);
    volumeRef.current = clamped;
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = clamped * 1.5;
    }
    if (currentAudioRef.current) {
      currentAudioRef.current.volume = Math.min(1, clamped);
    }
  };
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const currentAudioUrlRef = useRef<string | null>(null);
  const currentRafRef = useRef<number>(0);

  const unlockAudio = async () => {
    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioContext();
      }
      if (audioCtxRef.current.state === "suspended") {
        await audioCtxRef.current.resume();
      }
      setAudioUnlocked(audioCtxRef.current.state === "running");
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    document.body.className = isOverlay ? "overlay-mode" : "dashboard-mode";
  }, [isOverlay]);

  useEffect(() => {
    const onFirstClick = () => {
      void unlockAudio();
    };
    window.addEventListener("pointerdown", onFirstClick, { once: true });
    return () => window.removeEventListener("pointerdown", onFirstClick);
  }, []);

  useEffect(() => {
    fetch(`${API_BASE}/api/avatar/current?channel=${encodeURIComponent(channel)}`)
      .then((r) => r.json())
      .then((d) => {
        if (d?.url) {
          const resolved = d.url.startsWith("http") ? d.url : `${API_BASE}${d.url}`;
          setVrmUrl(resolved);
        }
      })
      .catch(() => {});
  }, [channel]);

  useEffect(() => {
    if (isOverlay) return;
    fetch(`${API_BASE}/api/tunnel/url`)
      .then((r) => r.json())
      .then((d) => {
        if (d?.url) {
          setTunnelBaseUrl(d.url);
          try {
            localStorage.setItem("zuzuki_tunnel_url", d.url);
          } catch {
            // ignore
          }
        } else {
          setTunnelBaseUrl("");
          try {
            localStorage.removeItem("zuzuki_tunnel_url");
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {});
    fetch(`${API_BASE}/health`)
      .then((r) => r.json())
      .then((d) => {
        if (d?.tts_quota) setTtsQuota(d.tts_quota);
      })
      .catch(() => {});
  }, [isOverlay]);

  const playNextInQueue = async () => {
    if (playingRef.current || queueRef.current.length === 0) return;
    playingRef.current = true;
    const item = queueRef.current.shift()!;

    setEmotion(item.emotion || "happy");
    setSubtitle(item.text);
    setViewerQuestion(item.question);
    setViewerAuthor(item.is_event ? "Game Event" : item.author);
    setIsSpeaking(true);
    setIsSinging(Boolean(item.is_singing));

    try {
      if (!item.audio_base64) {
        let rafId = 0;
        const updateMouth = () => {
          setMouthOpen(0.2 + Math.random() * 0.45);
          rafId = requestAnimationFrame(updateMouth);
        };
        updateMouth();
        window.setTimeout(() => {
          cancelAnimationFrame(rafId);
          setMouthOpen(0);
          setIsSpeaking(false);
          playingRef.current = false;
          playNextInQueue();
        }, 2500);
        return;
      }

      const byteChars = atob(item.audio_base64);
      const byteNumbers = new Uint8Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) {
        byteNumbers[i] = byteChars.charCodeAt(i);
      }
      const blob = new Blob([byteNumbers], {
        type: item.audio_mime_type || "audio/mpeg",
      });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      currentAudioRef.current = audio;
      currentAudioUrlRef.current = url;

      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioContext();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") {
        // Never block indefinitely in OBS Browser Source where there is no user gesture
        await Promise.race([
          ctx.resume().catch(() => {}),
          new Promise<void>((resolve) => window.setTimeout(resolve, 150)),
        ]);
      }
      setAudioUnlocked(ctx.state === "running");

      let rafId = 0;
      if (ctx.state === "running") {
        const source = ctx.createMediaElementSource(audio);
        const analyser = ctx.createAnalyser();
        const gainNode = ctx.createGain();
        gainNode.gain.value = volumeRef.current * 1.5;
        gainNodeRef.current = gainNode;
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.2;
        source.connect(analyser);
        analyser.connect(gainNode);
        gainNode.connect(ctx.destination);

        const timeData = new Uint8Array(analyser.fftSize);
        const updateMouth = () => {
          analyser.getByteTimeDomainData(timeData);
          let sumSq = 0;
          for (let i = 0; i < timeData.length; i++) {
            const norm = (timeData[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / timeData.length);
          // Gate quiet pauses so mouth closes cleanly between syllables/words
          const level = rms < 0.025 ? 0 : Math.min(1, (rms - 0.025) * 7.5);
          setMouthOpen(level);
          rafId = requestAnimationFrame(updateMouth);
          currentRafRef.current = rafId;
        };
        updateMouth();
      } else {
        gainNodeRef.current = null;
        audio.volume = Math.min(1, volumeRef.current);
        // Fallback mouth animation if AudioContext is still suspended
        const updateMouth = () => {
          setMouthOpen(0.25 + Math.random() * 0.45);
          rafId = requestAnimationFrame(updateMouth);
          currentRafRef.current = rafId;
        };
        updateMouth();
      }

      audio.onended = () => {
        cancelAnimationFrame(rafId);
        URL.revokeObjectURL(url);
        currentAudioRef.current = null;
        currentAudioUrlRef.current = null;
        setMouthOpen(0);
        setIsSpeaking(false);
        setIsSinging(false);
        playingRef.current = false;
        playNextInQueue();
      };

      audio.onerror = () => {
        cancelAnimationFrame(rafId);
        URL.revokeObjectURL(url);
        currentAudioRef.current = null;
        currentAudioUrlRef.current = null;
        setMouthOpen(0);
        setIsSpeaking(false);
        setIsSinging(false);
        playingRef.current = false;
        playNextInQueue();
      };

      await audio.play();
    } catch {
      currentAudioRef.current = null;
      currentAudioUrlRef.current = null;
      setMouthOpen(0);
      setIsSpeaking(false);
      setIsSinging(false);
      playingRef.current = false;
      playNextInQueue();
    }
  };

  // WebSocket connection with auto-reconnect
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | undefined;
    let closedByUser = false;

    const connect = () => {
      ws = new WebSocket(`${WS_BASE}/ws/${encodeURIComponent(channel)}`);
      ws.onopen = () => setConnected(true);
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.tts_quota) setTtsQuota(data.tts_quota);
          if (data.type === "volume" && typeof data.volume === "number") {
            applyVolumeLocally(data.volume);
            return;
          }
          if (data.type === "avatar_updated" && data.url) {
            const resolved = data.url.startsWith("http") ? data.url : `${API_BASE}${data.url}`;
            setVrmUrl(resolved);
          } else if (data.type === "stop_sing") {
            if (currentAudioRef.current) {
              currentAudioRef.current.pause();
              currentAudioRef.current = null;
            }
            if (currentAudioUrlRef.current) {
              URL.revokeObjectURL(currentAudioUrlRef.current);
              currentAudioUrlRef.current = null;
            }
            cancelAnimationFrame(currentRafRef.current);
            setMouthOpen(0);
            setIsSpeaking(false);
            setIsSinging(false);
            playingRef.current = false;
            playNextInQueue();
          } else if (data.type === "speak") {
            queueRef.current.push(data as SpeakPayload);
            playNextInQueue();
          }
        } catch {
          // ignore malformed messages
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closedByUser) {
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
    };

    connect();
    return () => {
      closedByUser = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [channel]);

  const sendSimulated = async (message: string, isEvent = false) => {
    if (!message.trim()) return;
    setBusy(true);
    setStatusNote("Sending...");
    // Unlock Web Audio on user gesture so autoplay never blocks the reply
    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioContext();
      }
      if (audioCtxRef.current.state === "suspended") {
        await audioCtxRef.current.resume();
      }
    } catch {
      // ignore
    }
    try {
      const res = await fetch(`${API_BASE}/api/chat/simulate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          author: isEvent ? "Game" : simAuthor,
          message,
          is_event: isEvent,
        }),
      });
      if (!res.ok) throw new Error("Request failed");
      const data = await res.json();
      setStatusNote(
        data.replied
          ? `Replied: ${data.text}`
          : "Ignored (ප්‍රශ්නයක් හෝ spam එකක් නොවන නිසා reply කළේ නෑ)."
      );
    } catch {
      setStatusNote("Backend connect වෙන්න බෑ (localhost:8000 running ද බලන්න).");
    } finally {
      setBusy(false);
    }
  };

  const toggleYouTube = async (start: boolean) => {
    setBusy(true);
    setStatusNote("");
    try {
      const endpoint = start ? "/api/youtube/start" : "/api/youtube/stop";
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel, video_id: ytVideoId }),
      });
      if (!res.ok) throw new Error("Request failed");
      setStatusNote(start ? `YouTube Live (${ytVideoId}) connected!` : "YouTube Live stopped.");
    } catch {
      setStatusNote("YouTube listener connect කරන්න බැරි වුණා.");
    } finally {
      setBusy(false);
    }
  };

  if (isOverlay) {
    if (walkActive) {
      return (
        <div style={{ width: "100vw", height: "100vh", position: "relative", overflow: "hidden", pointerEvents: "none" }}>
          <div
            ref={walkWrapperRef}
            style={{
              position: "fixed",
              bottom: 0,
              left: 0,
              width: "235px",
              height: "320px",
              transform: "translate3d(16px, 0, 0)",
              willChange: "transform",
            }}
          >
            <Avatar3D
              mouthOpen={mouthOpen}
              emotion={emotion}
              isSpeaking={isSpeaking}
              isSinging={isSinging}
              vrmUrl={vrmUrl}
              altAnimationUrl={pauseAnimUrl}
              useAltAnimation={useAltAnim || isSpeaking}
              showSubtitle={false}
              fullBody={true}
              facingYaw={facingYaw}
              isWalking={walkActive && !isSpeaking && !useAltAnim}
            />
          </div>
        </div>
      );
    }
    return (
      <div style={{ width: "100vw", height: "100vh", display: "flex", alignItems: "flex-end", justifyContent: "center", paddingBottom: "12px" }}>
        <Avatar3D
          mouthOpen={mouthOpen}
          emotion={emotion}
          isSpeaking={isSpeaking}
          isSinging={isSinging}
          vrmUrl={vrmUrl}
          altAnimationUrl={pauseAnimUrl}
          useAltAnimation={true}
          showSubtitle={false}
        />
      </div>
    );
  }

  const obsUrl = `${window.location.origin}/?mode=overlay&channel=${encodeURIComponent(channel)}`;
  const publicObsUrl = tunnelBaseUrl
    ? `${tunnelBaseUrl}/?mode=overlay&channel=${encodeURIComponent(channel)}`
    : "";

  const sendDirectSpeak = async () => {
    if (!directText.trim()) return;
    setBusy(true);
    await unlockAudio();
    try {
      const res = await fetch(`${API_BASE}/api/speak/direct`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          text: directText,
          emotion: directEmotion,
        }),
      });
      if (!res.ok) throw new Error("Request failed");
      setDirectText("");
      setStatusNote("Zuzuki කියවනවා...");
    } catch {
      setStatusNote("Direct speak යවන්න බැරි වුණා.");
    } finally {
      setBusy(false);
    }
  };

  const handleGetTunnelLink = async () => {
    setBusy(true);
    setStatusNote("Public tunnel link එක ගන්නවා...");
    try {
      const res = await fetch(`${API_BASE}/api/tunnel/start`, { method: "POST" });
      const data = await res.json();
      if (data?.url) {
        setTunnelBaseUrl(data.url);
        try {
          localStorage.setItem("zuzuki_tunnel_url", data.url);
        } catch {
          // ignore
        }
        setStatusNote("Public OBS link ready!");
      } else {
        setStatusNote("Tunnel start කරන්න බැරි වුණා.");
      }
    } catch {
      setStatusNote("Tunnel service connect කරන්න බැරි වුණා.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: "1080px", margin: "0 auto", padding: "24px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "24px", alignItems: "start" }}>
      {/* Left: Live 2D Preview */}
      <div style={{ background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: "20px", padding: "20px", height: "500px", overflow: "hidden", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
          <h2 style={{ margin: 0, fontSize: "18px" }}>Mia 3D Live Preview</h2>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {ttsQuota && (
              <span
                title="Remaining Gemini Aoede voice replies today"
                style={{
                  fontSize: "12px",
                  padding: "4px 10px",
                  borderRadius: "999px",
                  background: ttsQuota.remaining > 10 ? "rgba(168,85,247,0.22)" : "rgba(239,68,68,0.22)",
                  color: ttsQuota.remaining > 10 ? "#d8b4fe" : "#fca5a5",
                  fontWeight: 600,
                }}
              >
                🎙️ {ttsQuota.remaining} Aoede
              </span>
            )}
            <button
              onClick={unlockAudio}
              style={{
                fontSize: "12px",
                padding: "4px 10px",
                borderRadius: "999px",
                border: "none",
                cursor: "pointer",
                background: audioUnlocked ? "rgba(56,189,248,0.2)" : "rgba(250,204,21,0.25)",
                color: audioUnlocked ? "#7dd3fc" : "#fde047",
                fontWeight: 600,
              }}
            >
              {audioUnlocked ? "🔊 Sound On" : "🔇 Enable Sound"}
            </button>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                padding: "3px 10px",
                borderRadius: "999px",
                background: "rgba(30,41,59,0.7)",
                border: "1px solid rgba(148,163,184,0.25)",
              }}
              title="Dashboard & Live OBS Volume"
            >
              <span style={{ fontSize: "11px", color: "#cbd5e1", fontWeight: 600 }}>
                {Math.round(volume * 100)}%
              </span>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={volume}
                onChange={(e) => {
                  const next = parseFloat(e.target.value);
                  applyVolumeLocally(next);
                  fetch(`${API_BASE}/api/volume`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ channel, volume: next }),
                  }).catch(() => {});
                }}
                style={{ width: "76px", accentColor: "#38bdf8", cursor: "pointer" }}
              />
            </div>
            <span style={{ fontSize: "12px", padding: "4px 10px", borderRadius: "999px", background: connected ? "rgba(34,197,94,0.2)" : "rgba(239,68,68,0.2)", color: connected ? "#4ade80" : "#f87171" }}>
              {connected ? "● Connected" : "○ Reconnecting..."}
            </span>
          </div>
        </div>
        <div style={{ flex: "1 1 auto", minHeight: 0, marginTop: "8px", overflow: "hidden" }}>
          <Avatar3D
            mouthOpen={mouthOpen}
            emotion={emotion}
            isSpeaking={isSpeaking}
            isSinging={isSinging}
            vrmUrl={vrmUrl}
            subtitle={subtitle}
            viewerQuestion={viewerQuestion}
            viewerAuthor={viewerAuthor}
          />
        </div>
      </div>

      {/* Right: Controls & OBS Link */}
      <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
        <div style={{ background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: "20px", padding: "20px" }}>
          <h3 style={{ marginTop: 0, marginBottom: "10px", fontSize: "16px" }}>1. OBS Browser Source URL</h3>
          <p style={{ margin: "0 0 10px", fontSize: "13px", color: "var(--muted)" }}>
            Streamer ගේ OBS Studio එකේ Browser Source එකට මේ link එක දාන්න (Background එක transparent):
          </p>
          <div style={{ display: "flex", gap: "8px", marginBottom: "10px" }}>
            <input
              readOnly
              value={obsUrl}
              style={{ flex: 1, padding: "10px", borderRadius: "10px", border: "1px solid var(--border)", background: "#101220", color: "#fff", fontSize: "13px" }}
            />
            <button
              onClick={() => navigator.clipboard.writeText(obsUrl)}
              style={{ padding: "10px 14px", borderRadius: "10px", border: "none", background: "var(--accent-2)", color: "#fff", cursor: "pointer", fontWeight: 600 }}
            >
              Copy
            </button>
          </div>
          <p style={{ margin: "0 0 6px", fontSize: "12px", color: "#7dd3fc" }}>
            🌐 Public Tunnel URL (වෙනත් PC එකක Streamer ගේ OBS එකට දෙන්න):
          </p>
          <div style={{ display: "flex", gap: "8px" }}>
            <input
              readOnly
              value={publicObsUrl || "Get Link click කරන්න..."}
              style={{ flex: 1, padding: "9px 10px", borderRadius: "10px", border: "1px solid var(--border)", background: "#101220", color: publicObsUrl ? "#4ade80" : "var(--muted)", fontSize: "12px" }}
            />
            <button
              disabled={busy}
              onClick={handleGetTunnelLink}
              style={{ padding: "9px 12px", borderRadius: "10px", border: "none", background: "#0ea5e9", color: "#fff", cursor: "pointer", fontWeight: 600, fontSize: "12px" }}
            >
              Get Link
            </button>
            <button
              disabled={!publicObsUrl}
              onClick={() => navigator.clipboard.writeText(publicObsUrl)}
              style={{ padding: "9px 12px", borderRadius: "10px", border: "none", background: "var(--accent-2)", color: "#fff", cursor: "pointer", fontWeight: 600, fontSize: "12px" }}
            >
              Copy
            </button>
          </div>
          <div style={{ marginTop: "10px", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <label style={{ fontSize: "13px", color: "var(--muted)" }}>Channel ID:</label>
            <input
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              style={{ padding: "6px 10px", borderRadius: "8px", border: "1px solid var(--border)", background: "#101220", color: "#fff", fontSize: "13px" }}
            />
            <label
              style={{
                padding: "6px 12px",
                borderRadius: "8px",
                border: "1px solid var(--border)",
                background: "#232740",
                color: "#fff",
                fontSize: "12px",
                cursor: "pointer",
              }}
            >
              📁 Load .vrm / .glb 3D Model
              <input
                type="file"
                accept=".vrm,.glb"
                style={{ display: "none" }}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const localPreview = URL.createObjectURL(file);
                  setVrmUrl(localPreview);
                  setStatusNote("3D model OBS එකට sync කරනවා...");
                  try {
                    const res = await fetch(
                      `${API_BASE}/api/avatar/upload?channel=${encodeURIComponent(channel)}`,
                      {
                        method: "POST",
                        headers: { "Content-Type": "application/octet-stream" },
                        body: file,
                      }
                    );
                    const data = await res.json();
                    if (data?.ok && data?.url) {
                      const resolved = data.url.startsWith("http") ? data.url : `${API_BASE}${data.url}`;
                      setVrmUrl(resolved);
                      setStatusNote("3D model OBS එකට sync වුණා (link වෙනස් නොකර)!");
                    } else {
                      setStatusNote("3D model local preview load වුණා.");
                    }
                  } catch {
                    setStatusNote("3D model local preview load වුණා.");
                  }
                }}
              />
            </label>
          </div>
        </div>

        <div style={{ background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: "20px", padding: "20px" }}>
          <h3 style={{ marginTop: 0, marginBottom: "10px", fontSize: "16px" }}>2. Test Sinhala Chat & Game Events</h3>
          <input
            value={simAuthor}
            onChange={(e) => setSimAuthor(e.target.value)}
            placeholder="Viewer Name"
            style={{ width: "100%", marginBottom: "8px", padding: "10px", borderRadius: "10px", border: "1px solid var(--border)", background: "#101220", color: "#fff" }}
          />
          <textarea
            rows={2}
            value={simMessage}
            onChange={(e) => setSimMessage(e.target.value)}
            placeholder="Singlish හෝ සිංහලෙන් chat message එකක් දාන්න..."
            style={{ width: "100%", marginBottom: "10px", padding: "10px", borderRadius: "10px", border: "1px solid var(--border)", background: "#101220", color: "#fff" }}
          />
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button
              disabled={busy}
              onClick={() => sendSimulated(simMessage, false)}
              style={{ padding: "10px 16px", borderRadius: "10px", border: "none", background: "var(--accent)", color: "#fff", cursor: "pointer", fontWeight: 600 }}
            >
              Send Chat
            </button>
            <button
              disabled={busy}
              onClick={() => sendSimulated("Streamer just got an insane headshot clutch!", true)}
              style={{ padding: "10px 14px", borderRadius: "10px", border: "1px solid var(--border)", background: "#232740", color: "#fff", cursor: "pointer" }}
            >
              🎯 Clutch Event
            </button>
            <button
              disabled={busy}
              onClick={() => sendSimulated("Streamer just died to the final boss!", true)}
              style={{ padding: "10px 14px", borderRadius: "10px", border: "1px solid var(--border)", background: "#232740", color: "#fff", cursor: "pointer" }}
            >
              💀 Died Event
            </button>
          </div>
        </div>

        <div style={{ background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: "20px", padding: "20px" }}>
          <h3 style={{ marginTop: 0, marginBottom: "10px", fontSize: "16px" }}>3. Connect YouTube Live Chat</h3>
          <div style={{ display: "flex", gap: "8px" }}>
            <input
              value={ytVideoId}
              onChange={(e) => setYtVideoId(e.target.value)}
              placeholder="YouTube Live Video ID (e.g. dQw4w9WgXcQ)"
              style={{ flex: 1, padding: "10px", borderRadius: "10px", border: "1px solid var(--border)", background: "#101220", color: "#fff" }}
            />
            <button
              disabled={busy || !ytVideoId}
              onClick={() => toggleYouTube(true)}
              style={{ padding: "10px 14px", borderRadius: "10px", border: "none", background: "#22c55e", color: "#0b150e", cursor: "pointer", fontWeight: 700 }}
            >
              Start
            </button>
            <button
              disabled={busy}
              onClick={() => toggleYouTube(false)}
              style={{ padding: "10px 14px", borderRadius: "10px", border: "none", background: "#ef4444", color: "#fff", cursor: "pointer", fontWeight: 600 }}
            >
              Stop
            </button>
          </div>
          {statusNote && <p style={{ marginTop: "10px", marginBottom: 0, fontSize: "13px", color: "#a5f3fc" }}>{statusNote}</p>}
        </div>

        <div style={{ background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: "20px", padding: "16px 20px" }}>
          <h3 style={{ marginTop: 0, marginBottom: "8px", fontSize: "15px" }}>4. Direct Speak (ඔයා Type කරන දේ කෙලින්ම කියවන්න)</h3>
          <div style={{ display: "flex", gap: "8px", marginBottom: "8px" }}>
            <input
              value={directText}
              onChange={(e) => setDirectText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy) void sendDirectSpeak();
              }}
              placeholder="Mia ලවා කියවන්න ඕන දේ මෙතන type කරන්න..."
              style={{ flex: 1, padding: "9px 10px", borderRadius: "10px", border: "1px solid var(--border)", background: "#101220", color: "#fff", fontSize: "13px" }}
            />
            <select
              value={directEmotion}
              onChange={(e) => setDirectEmotion(e.target.value as Emotion)}
              style={{ padding: "8px", borderRadius: "10px", border: "1px solid var(--border)", background: "#101220", color: "#fff", fontSize: "12px" }}
            >
              <option value="happy">Happy</option>
              <option value="excited">Excited</option>
              <option value="surprised">Surprised</option>
              <option value="thinking">Thinking</option>
              <option value="angry">Angry</option>
              <option value="neutral">Neutral</option>
            </select>
            <button
              disabled={busy || !directText.trim()}
              onClick={sendDirectSpeak}
              style={{ padding: "9px 14px", borderRadius: "10px", border: "none", background: "var(--accent)", color: "#fff", cursor: "pointer", fontWeight: 600 }}
            >
              Speak
            </button>
          </div>
        </div>

        <div style={{ background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: "20px", padding: "16px 20px" }}>
          <h3 style={{ marginTop: 0, marginBottom: "8px", fontSize: "15px" }}>5. Gemini API Keys (Settings)</h3>
          <div style={{ display: "flex", gap: "8px" }}>
            <input
              type="password"
              value={apiKeysInput}
              onChange={(e) => setApiKeysInput(e.target.value)}
              placeholder="Paste Gemini API key(s) separated by commas..."
              style={{ flex: 1, padding: "8px 10px", borderRadius: "10px", border: "1px solid var(--border)", background: "#101220", color: "#fff", fontSize: "13px" }}
            />
            <button
              disabled={busy || !apiKeysInput.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await fetch(`${API_BASE}/api/settings/keys`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ api_keys: apiKeysInput }),
                  });
                  if (!res.ok) throw new Error();
                  setApiKeysInput("");
                  setStatusNote("Gemini API key(s) saved!");
                } catch {
                  setStatusNote("API key save කරන්න බැරි වුණා.");
                } finally {
                  setBusy(false);
                }
              }}
              style={{ padding: "8px 14px", borderRadius: "10px", border: "none", background: "var(--accent-2)", color: "#fff", cursor: "pointer", fontWeight: 600 }}
            >
              Save
            </button>
          </div>
        </div>

        <div style={{ background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: "20px", padding: "16px 20px" }}>
          <h3 style={{ marginTop: 0, marginBottom: "8px", fontSize: "15px" }}>6. Sing Song (MP3 / WAV සින්දුවක් කියවන්න)</h3>
          <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
            <input
              type="file"
              accept="audio/*"
              onChange={(e) => setSongFile(e.target.files?.[0] || null)}
              style={{ flex: 1, fontSize: "12px", color: "#cbd5e1" }}
            />
            <button
              disabled={busy || !songFile}
              onClick={async () => {
                if (!songFile) return;
                setBusy(true);
                await unlockAudio();
                try {
                  const buf = await songFile.arrayBuffer();
                  const bytes = new Uint8Array(buf);
                  let bin = "";
                  for (let i = 0; i < bytes.length; i += 8192) {
                    bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
                  }
                  const b64 = btoa(bin);
                  const res = await fetch(`${API_BASE}/api/sing/play`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      channel,
                      title: songFile.name.replace(/\.[^.]+$/, ""),
                      audio_base64: b64,
                      audio_mime_type: songFile.type || "audio/mpeg",
                    }),
                  });
                  if (!res.ok) throw new Error();
                  setStatusNote(`🎵 Singing: ${songFile.name}`);
                } catch {
                  setStatusNote("සින්දුව play කරන්න බැරි වුණා.");
                } finally {
                  setBusy(false);
                }
              }}
              style={{ padding: "8px 14px", borderRadius: "10px", border: "none", background: "var(--accent)", color: "#fff", cursor: "pointer", fontWeight: 600 }}
            >
              🎵 Sing
            </button>
            <button
              onClick={async () => {
                await fetch(`${API_BASE}/api/sing/stop`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ channel }),
                }).catch(() => {});
                setStatusNote("සින්දුව නැවැත්තුවා.");
              }}
              style={{ padding: "8px 12px", borderRadius: "10px", border: "1px solid var(--border)", background: "#ef4444", color: "#fff", cursor: "pointer", fontWeight: 600 }}
            >
              ⏹️ Stop
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
