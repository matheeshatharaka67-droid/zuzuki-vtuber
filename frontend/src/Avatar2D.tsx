import React from "react";

export type Emotion = "neutral" | "happy" | "excited" | "surprised" | "thinking";

interface Avatar2DProps {
  mouthOpen: number; // 0.0 to 1.0
  emotion: Emotion;
  isSpeaking: boolean;
  aiName?: string;
  subtitle?: string;
  viewerQuestion?: string;
  viewerAuthor?: string;
}

const EMOTION_COLORS: Record<Emotion, string> = {
  happy: "#ff4f9a",
  excited: "#22d3ee",
  surprised: "#facc15",
  thinking: "#a855f7",
  neutral: "#38bdf8",
};

export const Avatar2D: React.FC<Avatar2DProps> = ({
  mouthOpen,
  emotion,
  isSpeaking,
  aiName = "Nethmi",
  subtitle,
  viewerQuestion,
  viewerAuthor,
}) => {
  const clamped = Math.max(0, Math.min(1, mouthOpen));
  const glowColor = EMOTION_COLORS[emotion] || "#38bdf8";
  const ringScale = isSpeaking ? 1 + clamped * 0.045 : 1;
  const glowSize = isSpeaking ? 18 + clamped * 28 : 14;

  // 7 equalizer bars reactive to voice volume
  const barHeights = [0.45, 0.75, 1.0, 0.65, 0.95, 0.7, 0.4].map((mult) =>
    isSpeaking ? Math.max(4, Math.round(6 + clamped * 22 * mult)) : 4
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "flex-end",
        width: "100%",
        height: "100%",
        position: "relative",
        userSelect: "none",
      }}
    >
      {/* Subtitle & Viewer Question Bubble */}
      {(subtitle || viewerQuestion) && (
        <div
          style={{
            maxWidth: "460px",
            width: "92%",
            marginBottom: "12px",
            padding: "12px 16px",
            borderRadius: "16px",
            background: "rgba(12, 14, 28, 0.9)",
            border: `1.5px solid ${glowColor}`,
            boxShadow: `0 8px 28px rgba(0,0,0,0.55), 0 0 14px ${glowColor}44`,
            backdropFilter: "blur(8px)",
            color: "#ffffff",
          }}
        >
          {viewerQuestion && (
            <div
              style={{
                fontSize: "12px",
                color: "#b8c0ff",
                marginBottom: "6px",
                display: "flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <span
                style={{
                  background: "rgba(124, 92, 255, 0.35)",
                  padding: "2px 7px",
                  borderRadius: "999px",
                  fontWeight: 600,
                }}
              >
                {viewerAuthor || "Chat"}
              </span>
              <span>{viewerQuestion}</span>
            </div>
          )}
          {subtitle && (
            <div style={{ fontSize: "15px", fontWeight: 600, lineHeight: 1.45 }}>
              <span style={{ color: "#ff74b1", marginRight: "6px" }}>{aiName}:</span>
              {subtitle}
            </div>
          )}
        </div>
      )}

      {/* Cyberpunk Digital Girl Portrait + Audio-Reactive Neon HUD */}
      <div
        className={isSpeaking ? "avatar-talking" : "avatar-idle"}
        style={{
          position: "relative",
          width: "260px",
          height: "260px",
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {/* Outer reactive neon ring */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "50%",
            border: `3px solid ${glowColor}`,
            boxShadow: `0 0 ${glowSize}px ${glowColor}, inset 0 0 ${glowSize * 0.5}px ${glowColor}88`,
            transform: `scale(${ringScale})`,
            transition: "transform 0.06s ease-out, box-shadow 0.08s ease-out",
            pointerEvents: "none",
          }}
        />

        {/* Avatar Image */}
        <img
          src="/nethmi-avatar.jpg"
          alt={aiName}
          style={{
            width: "248px",
            height: "248px",
            borderRadius: "50%",
            objectFit: "cover",
            display: "block",
            filter: isSpeaking ? "brightness(1.06) contrast(1.04)" : "brightness(0.97)",
          }}
        />

        {/* Live Voice Equalizer Pill */}
        <div
          style={{
            position: "absolute",
            bottom: "-8px",
            padding: "5px 12px",
            borderRadius: "999px",
            background: "rgba(10, 12, 24, 0.92)",
            border: `1.5px solid ${glowColor}`,
            boxShadow: `0 0 12px ${glowColor}66`,
            display: "flex",
            alignItems: "center",
            gap: "4px",
            height: "28px",
          }}
        >
          {barHeights.map((h, idx) => (
            <span
              key={idx}
              style={{
                width: "3px",
                height: `${h}px`,
                borderRadius: "2px",
                background: idx % 2 === 0 ? "#22d3ee" : "#ff4f9a",
                transition: "height 0.06s ease-out",
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
