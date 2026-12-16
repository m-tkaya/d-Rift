"use client";

import React, { useState } from "react";
import { getChampionPortraitUrl } from "@/lib/draft-engine";

interface ChampAvatarProps {
  name: string;
  ddKey?: string;
  size?: "xs" | "sm" | "md" | "lg";
  burnedGame?: number;
  banned?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: "w-6 h-6 text-[10px]",
  sm: "w-8 h-8 text-[11px]",
  md: "w-10 h-10 text-xs",
  lg: "w-12 h-12 text-sm",
};

export function ChampAvatar({
  name,
  ddKey,
  size = "sm",
  burnedGame,
  banned = false,
  className = "",
}: ChampAvatarProps) {
  const [imgError, setImgError] = useState(false);
  const url = !imgError ? getChampionPortraitUrl(name, ddKey) : null;
  const clean = name.replace(/[^A-Za-z ]/g, "").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toUpperCase()
      : clean.slice(0, 2).toUpperCase() || "CH";

  return (
    <div
      className={`relative shrink-0 overflow-hidden rounded-[4px] border border-[#263042] bg-[#161D2A] select-none ${SIZE_MAP[size]} ${className}`}
      title={burnedGame ? `${name} — Fearless Locked (Game ${burnedGame})` : name}
    >
      {url ? (
        <img
          src={url}
          alt={name}
          loading="lazy"
          onError={() => setImgError(true)}
          className={`h-full w-full object-cover ${
            burnedGame || banned ? "grayscale opacity-40" : ""
          }`}
        />
      ) : (
        <div
          className={`flex h-full w-full items-center justify-center font-mono font-semibold tracking-tight text-[#B8C4D9] ${
            burnedGame || banned ? "opacity-40" : ""
          }`}
        >
          {initials}
        </div>
      )}

      {burnedGame !== undefined && (
        <div className="absolute inset-0 flex items-end justify-end bg-[repeating-linear-gradient(-45deg,rgba(217,119,6,0.16),rgba(217,119,6,0.16)_3px,transparent_3px,transparent_6px)] p-[2px]">
          <span className="rounded-[2px] bg-[#1A1307]/95 px-1 py-[0.5px] font-mono text-[9px] font-semibold leading-none text-[#F59E0B] border border-[#D97706]/60">
            G{burnedGame}
          </span>
        </div>
      )}

      {banned && !burnedGame && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0B0E14]/55">
          <div className="h-[1.5px] w-[130%] -rotate-45 bg-[#E5484D]" />
        </div>
      )}
    </div>
  );
}
