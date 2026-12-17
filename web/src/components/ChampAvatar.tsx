"use client";

import React, { useEffect, useState } from "react";
import { getChampionPortraitUrl, getChampionSplashUrl } from "@/lib/draft-engine";

interface ChampAvatarProps {
  name: string;
  ddKey?: string;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  burnedGame?: number;
  banned?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: "w-6 h-6 text-[9.5px]",
  sm: "w-8 h-8 text-[10.5px]",
  md: "w-10 h-10 text-xs",
  lg: "w-12 h-12 text-sm",
  xl: "w-14 h-14 text-base",
};

function getChampMonogram(name: string): string {
  const clean = name.replace(/[^A-Za-z ]/g, "").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  return words.length >= 2
    ? `${words[0][0]}${words[1][0]}`.toUpperCase()
    : clean.slice(0, 2).toUpperCase() || "CH";
}

export function ChampAvatar({
  name,
  ddKey,
  size = "sm",
  burnedGame,
  banned = false,
  className = "",
}: ChampAvatarProps) {
  const [imgError, setImgError] = useState(false);

  // V2 Fix: Reset error state whenever champion prop changes!
  useEffect(() => {
    setImgError(false);
  }, [name, ddKey]);

  const url = !imgError ? getChampionPortraitUrl(name, ddKey) : null;
  const initials = getChampMonogram(name);

  return (
    <div
      className={`relative shrink-0 overflow-hidden rounded-[6px] border border-white/12 bg-[#14141B] select-none shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] ${SIZE_MAP[size]} ${className}`}
      title={burnedGame ? `${name} — Fearless Locked (Game ${burnedGame})` : name}
    >
      {url ? (
        <img
          src={url}
          alt={name}
          loading="lazy"
          onError={() => setImgError(true)}
          className={`h-full w-full object-cover scale-[1.08] ${
            burnedGame
              ? "grayscale contrast-75 opacity-35"
              : banned
                ? "grayscale-[60%] brightness-85 opacity-80"
                : ""
          }`}
        />
      ) : (
        <div
          className={`relative flex h-full w-full items-center justify-center bg-[radial-gradient(circle_at_35%_25%,#262033_0%,#0E0F16_80%)] font-display font-bold tracking-wider text-[#D9B36C] ${
            burnedGame || banned ? "opacity-35" : ""
          }`}
        >
          <svg
            viewBox="0 0 32 32"
            className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
            fill="none"
          >
            <path d="M16 3L28 16L16 29L4 16L16 3Z" stroke="#D9B36C" strokeWidth="1.4" />
          </svg>
          <span className="relative z-10">{initials}</span>
        </div>
      )}

      {burnedGame !== undefined && (
        <div className="absolute inset-0 flex items-end justify-end bg-[repeating-linear-gradient(-45deg,rgba(217,119,6,0.18),rgba(217,119,6,0.18)_3px,transparent_3px,transparent_6px)] p-[2px]">
          <span className="rounded-[2px] border border-[#D97706]/70 bg-[#171106]/95 px-1 py-[0.5px] font-mono text-[8.5px] font-bold leading-none text-[#FBBF24]">
            G{burnedGame}
          </span>
        </div>
      )}

      {banned && !burnedGame && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#09070B]/25 ring-1 ring-inset ring-[#E5485E]/65">
          <div className="h-[2px] w-[135%] -rotate-45 bg-[#E5485E] shadow-[0_0_6px_rgba(229,72,94,0.9)]" />
        </div>
      )}
    </div>
  );
}

/**
 * Full-bleed horizontal Riot Splash-Art backdrop for Broadcast Draft Pick Slots & Hero Calls.
 */
export function ChampSplashBackdrop({
  name,
  ddKey,
  align = "left",
  dimmed = false,
  tone = "neutral",
}: {
  name: string;
  ddKey?: string;
  align?: "left" | "right";
  dimmed?: boolean;
  tone?: "neutral" | "ruby" | "gold";
}) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [name, ddKey]);

  const splashUrl = !imgError ? getChampionSplashUrl(name, ddKey) : null;

  const scrimGradient =
    tone === "ruby"
      ? "linear-gradient(90deg, rgba(20,9,13,0.97) 0%, rgba(22,10,14,0.88) 52%, rgba(22,10,14,0.34) 100%)"
      : align === "left"
        ? "linear-gradient(90deg, rgba(10,10,14,0.97) 0%, rgba(14,14,19,0.86) 50%, rgba(14,14,19,0.22) 100%)"
        : "linear-gradient(270deg, rgba(10,10,14,0.97) 0%, rgba(14,14,19,0.86) 50%, rgba(14,14,19,0.22) 100%)";

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden select-none" aria-hidden="true">
      {splashUrl ? (
        <img
          src={splashUrl}
          alt=""
          loading="lazy"
          onError={() => setImgError(true)}
          className={`h-full w-full object-cover transition-transform duration-500 ${
            align === "left" ? "object-[76%_18%]" : "object-[24%_18%] scale-x-[-1]"
          } ${dimmed ? "grayscale opacity-28" : tone === "ruby" ? "grayscale-[35%] opacity-52" : "opacity-65"}`}
        />
      ) : (
        <div
          className="h-full w-full"
          style={{
            background:
              tone === "ruby"
                ? "radial-gradient(ellipse at 82% 35%, rgba(229,72,94,0.24), rgba(16,10,13,0.98) 72%)"
                : "radial-gradient(ellipse at 82% 35%, rgba(217,179,108,0.22), rgba(12,12,16,0.98) 72%)",
          }}
        />
      )}

      <div className="absolute inset-0" style={{ background: scrimGradient }} />
    </div>
  );
}
