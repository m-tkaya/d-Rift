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
  xs: "w-6 h-6 text-[9.5px] rounded-[5px]",
  sm: "w-8 h-8 text-[10.5px] rounded-[6px]",
  md: "w-10 h-10 text-xs rounded-[7px]",
  lg: "w-12 h-12 text-sm rounded-[8px]",
  xl: "w-14 h-14 text-base rounded-[9px]",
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

  useEffect(() => {
    setImgError(false);
  }, [name, ddKey]);

  const url = !imgError ? getChampionPortraitUrl(name, ddKey) : null;
  const initials = getChampMonogram(name);

  return (
    <div
      className={`relative shrink-0 overflow-hidden bg-[#19191E] ring-1 ring-inset ring-white/10 select-none ${SIZE_MAP[size]} ${className}`}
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
              ? "grayscale contrast-75 opacity-30"
              : banned
                ? "grayscale-[65%] brightness-75 opacity-80"
                : ""
          }`}
        />
      ) : (
        <div
          className={`relative flex h-full w-full items-center justify-center bg-[#1F1F27] font-display font-bold text-[#D4D4D8] ${
            burnedGame || banned ? "opacity-35" : ""
          }`}
        >
          <span>{initials}</span>
        </div>
      )}

      {burnedGame !== undefined && (
        <div className="absolute inset-0 flex items-end justify-end bg-black/45 p-[2px]">
          <span className="rounded-[3px] bg-[#E2B978] px-1 py-[0.5px] font-mono text-[8.5px] font-bold leading-none text-[#09090B]">
            G{burnedGame}
          </span>
        </div>
      )}

      {banned && !burnedGame && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 ring-1 ring-inset ring-[#EF4444]/70">
          <div className="h-[2px] w-[135%] -rotate-45 bg-[#EF4444]" />
        </div>
      )}
    </div>
  );
}

/**
 * Full-bleed horizontal Riot Splash-Art backdrop for Hero Banners, Broadcast Draft Pick Slots, and Podium Cards.
 */
export function ChampSplashBackdrop({
  name,
  ddKey,
  align = "left",
  dimmed = false,
  tone = "neutral",
  variant = "slot",
}: {
  name: string;
  ddKey?: string;
  align?: "left" | "right";
  dimmed?: boolean;
  tone?: "neutral" | "ruby" | "gold" | "blue";
  variant?: "slot" | "hero" | "podium";
}) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [name, ddKey]);

  const splashUrl = !imgError ? getChampionSplashUrl(name, ddKey) : null;

  const scrimGradient =
    variant === "hero"
      ? "linear-gradient(90deg, rgba(18,18,21,0.98) 0%, rgba(18,18,21,0.88) 38%, rgba(18,18,21,0.38) 72%, rgba(18,18,21,0.18) 100%), linear-gradient(180deg, rgba(18,18,21,0.12) 0%, rgba(18,18,21,0.88) 100%)"
      : variant === "podium"
        ? "linear-gradient(180deg, rgba(18,18,21,0.15) 0%, rgba(18,18,21,0.68) 65%, rgba(18,18,21,0.96) 100%)"
        : tone === "ruby"
          ? "linear-gradient(90deg, rgba(22,12,15,0.96) 0%, rgba(22,12,15,0.86) 52%, rgba(22,12,15,0.34) 100%)"
          : tone === "blue"
            ? "linear-gradient(90deg, rgba(14,19,29,0.96) 0%, rgba(14,19,29,0.84) 52%, rgba(14,19,29,0.30) 100%)"
            : align === "left"
              ? "linear-gradient(90deg, rgba(16,16,20,0.96) 0%, rgba(16,16,20,0.84) 50%, rgba(16,16,20,0.24) 100%)"
              : "linear-gradient(270deg, rgba(16,16,20,0.96) 0%, rgba(16,16,20,0.84) 50%, rgba(16,16,20,0.24) 100%)";

  const imgClass =
    variant === "hero"
      ? "object-[75%_22%] opacity-90"
      : variant === "podium"
        ? "object-[50%_20%] opacity-85"
        : `${align === "left" ? "object-[76%_18%]" : "object-[24%_18%] scale-x-[-1]"} ${
            dimmed ? "grayscale opacity-25" : tone === "ruby" ? "grayscale-[30%] opacity-55" : "opacity-68"
          }`;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden select-none" aria-hidden="true">
      {splashUrl ? (
        <img
          src={splashUrl}
          alt=""
          loading="lazy"
          onError={() => setImgError(true)}
          className={`h-full w-full object-cover transition-transform duration-500 ${imgClass}`}
        />
      ) : (
        <div className="h-full w-full bg-[#16161B]" />
      )}

      <div className="absolute inset-0" style={{ background: scrimGradient }} />
    </div>
  );
}
