"use client";

import React, { memo, useEffect, useRef, useState } from "react";
import {
  getChampionCenteredSplashUrl,
  getChampionLoadingUrl,
  getChampionPortraitUrl,
  getChampionSplashUrl,
} from "@/lib/draft-engine";
import type { Locale } from "@/lib/types";

interface ChampAvatarProps {
  name: string;
  ddKey?: string;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  burnedGame?: number;
  banned?: boolean;
  locale?: Locale;
  className?: string;
}

const SIZE_MAP = {
  xs: "w-6 h-6 text-[9.5px] rounded-md",
  sm: "w-8 h-8 text-[10.5px] rounded-lg",
  md: "w-10 h-10 text-xs rounded-xl",
  lg: "w-12 h-12 text-sm rounded-xl",
  xl: "w-14 h-14 text-base rounded-2xl",
};

function getChampMonogram(name: string): string {
  const clean = name.replace(/[^A-Za-z ]/g, "").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  return words.length >= 2
    ? `${words[0][0]}${words[1][0]}`.toUpperCase()
    : clean.slice(0, 2).toUpperCase() || "CH";
}

export const ChampAvatar = memo(function ChampAvatar({
  name,
  ddKey,
  size = "sm",
  burnedGame,
  banned = false,
  className = "",
}: ChampAvatarProps) {
  const [imgStep, setImgStep] = useState<0 | 1 | 2 | 3>(0);
  const [retrying, setRetrying] = useState(false);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setImgStep(0);
    setRetrying(false);
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [name, ddKey]);

  const scheduleNextRetry = (fromStep: 0 | 1 | 2 | 3) => {
    if (fromStep >= 2) {
      setImgStep(3);
      setRetrying(false);
      return;
    }
    setRetrying(true);
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    const nextStep = (fromStep + 1) as 1 | 2;
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      setImgStep(nextStep);
      setRetrying(false);
    }, fromStep === 0 ? 350 : 900);
  };

  const rawUrl = imgStep < 3 && !retrying ? getChampionPortraitUrl(name, ddKey) : null;
  const baseUrl = rawUrl && rawUrl.trim().length > 0 ? rawUrl : null;
  const url =
    baseUrl && imgStep > 0
      ? `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}r=${imgStep}`
      : baseUrl;
  const imgLoaded = Boolean(url && loadedUrl === url);

  // Catch SSR pre-hydration CDN drops & already-cached images without racing with React state resets
  useEffect(() => {
    const el = imgRef.current;
    if (!el || !url || !el.complete) return;
    if (el.naturalWidth > 0) {
      setLoadedUrl(url);
    } else if (imgStep < 3 && !retrying) {
      scheduleNextRetry(imgStep);
    }
  }, [url, imgStep, retrying]);

  const initials = getChampMonogram(name);

  return (
    <div
      className={`relative isolate shrink-0 overflow-hidden bg-[#172033] select-none ${
        banned && !burnedGame ? "" : "ring-1 ring-inset ring-black/15"
      } ${SIZE_MAP[size]} ${className}`}
      title={
        burnedGame
          ? `${name} — Fearless Locked (Game ${burnedGame})`
          : name
      }
    >
      {/* Styled monogram backdrop sits behind img until loaded so burst CDN loads NEVER show blank boxes */}
      {!imgLoaded && (
        <div
          aria-hidden="true"
          style={{ backgroundColor: "#172033", color: "#E2E8F0" }}
          className={`absolute inset-0 flex h-full w-full items-center justify-center bg-[#172033] font-display font-bold text-[#E2E8F0] ${
            burnedGame || banned ? "opacity-35" : ""
          }`}
        >
          <span style={{ color: "#E2E8F0" }}>{initials}</span>
        </div>
      )}

      {url && (
        <img
          key={url}
          ref={(el) => {
            imgRef.current = el;
            if (el && el.complete && el.naturalWidth > 0 && loadedUrl !== url) {
              setLoadedUrl(url);
            }
          }}
          src={url}
          alt={name}
          loading={size === "xs" || size === "sm" || size === "xl" ? "eager" : "lazy"}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setLoadedUrl(url)}
          onError={() => {
            setLoadedUrl(null);
            scheduleNextRetry(imgStep);
          }}
          className={`relative z-[1] h-full w-full object-cover scale-[1.08] transition-[transform,opacity] duration-200 ${
            !imgLoaded
              ? "opacity-0"
              : burnedGame
                ? "grayscale-[55%] brightness-90 opacity-85"
                : banned
                  ? "grayscale-[65%] brightness-75 opacity-80"
                  : "opacity-100"
          }`}
        />
      )}

      {burnedGame !== undefined && (
        <div
          data-avatar-overlay="1"
          style={{ backgroundColor: "rgba(14, 16, 20, 0.22)" }}
          className="absolute inset-0 z-[2] flex items-end justify-end rounded-[inherit] p-[2px]"
        >
          <span className="rounded bg-[#F59E0B] px-1 py-[0.5px] font-mono text-[8.5px] font-bold leading-none text-[#0E1014]">
            {`G${burnedGame}`}
          </span>
        </div>
      )}

      {banned && !burnedGame && (
        <div
          data-avatar-overlay="1"
          style={{ backgroundColor: "rgba(14, 16, 20, 0.28)" }}
          className="pointer-events-none absolute inset-0 z-[2] flex items-center justify-center rounded-[inherit] border-[1.5px] border-[#EF4444]"
        >
          <div className="h-[2px] w-[140%] -rotate-45 bg-[#EF4444]" />
        </div>
      )}
    </div>
  );
});

/**
 * Full-bleed cinematic Riot Centered Splash-Art backdrop (with automatic fallback to wide splash).
 * Designed to let rich LoL champion artwork glow cleanly behind Apple-TV-grade frosted glass & typography.
 */
export const ChampSplashBackdrop = memo(function ChampSplashBackdrop({
  name,
  ddKey,
  align = "left",
  dimmed = false,
  tone = "neutral",
  variant = "slot",
  hoverZoom = false,
}: {
  name: string;
  ddKey?: string;
  align?: "left" | "right";
  dimmed?: boolean;
  tone?: "neutral" | "ruby" | "gold" | "blue";
  variant?: "slot" | "hero" | "podium" | "spotlight" | "split-left" | "split-right";
  hoverZoom?: boolean;
}) {
  const [fallbackStep, setFallbackStep] = useState<0 | 1 | 2>(0);

  useEffect(() => {
    setFallbackStep(0);
  }, [name, ddKey]);

  const rawSplashUrl =
    fallbackStep === 0
      ? getChampionCenteredSplashUrl(name, ddKey)
      : fallbackStep === 1
        ? getChampionSplashUrl(name, ddKey)
        : null;
  const splashUrl = rawSplashUrl && rawSplashUrl.trim().length > 0 ? rawSplashUrl : null;

  // Verify decorative backdrop URL off-DOM so fallback advances cleanly without decorative <img> nodes
  useEffect(() => {
    if (!splashUrl || typeof window === "undefined") return;
    let cancelled = false;
    const probe = new window.Image();
    probe.onerror = () => {
      if (!cancelled) setFallbackStep((s) => (s < 2 ? ((s + 1) as 1 | 2) : 2));
    };
    probe.src = splashUrl;
    return () => {
      cancelled = true;
    };
  }, [splashUrl]);

  const slotDir = align === "right" ? "270deg" : "90deg";
  const scrimGradient =
    variant === "hero"
      ? "linear-gradient(100deg, rgba(14,16,20,0.96) 0%, rgba(14,16,20,0.84) 42%, rgba(14,16,20,0.28) 72%, rgba(14,16,20,0.44) 100%), linear-gradient(180deg, rgba(14,16,20,0.16) 0%, rgba(14,16,20,0.1) 45%, rgba(14,16,20,0.92) 100%)"
      : variant === "spotlight"
        ? "linear-gradient(102deg, rgba(14,16,20,0.97) 0%, rgba(14,16,20,0.82) 48%, rgba(14,16,20,0.16) 100%), linear-gradient(180deg, rgba(14,16,20,0.1) 0%, rgba(14,16,20,0.84) 100%)"
        : variant === "podium"
          ? "linear-gradient(180deg, rgba(14,16,20,0.06) 0%, rgba(14,16,20,0.34) 48%, rgba(14,16,20,0.94) 100%)"
          : variant === "split-left"
            ? "linear-gradient(90deg, rgba(14,16,20,0.42) 0%, rgba(14,16,20,0.78) 72%, rgba(14,16,20,0.98) 100%), linear-gradient(180deg, rgba(14,16,20,0.15) 0%, rgba(14,16,20,0.88) 100%)"
            : variant === "split-right"
              ? "linear-gradient(270deg, rgba(14,16,20,0.42) 0%, rgba(14,16,20,0.78) 72%, rgba(14,16,20,0.98) 100%), linear-gradient(180deg, rgba(14,16,20,0.15) 0%, rgba(14,16,20,0.88) 100%)"
              : tone === "ruby"
                ? `linear-gradient(${slotDir}, rgba(24,10,18,0.88) 0%, rgba(18,10,16,0.58) 48%, rgba(14,10,16,0.14) 100%)`
                : tone === "blue"
                  ? `linear-gradient(${slotDir}, rgba(8,18,34,0.88) 0%, rgba(10,16,28,0.58) 48%, rgba(10,16,28,0.14) 100%)`
                  : `linear-gradient(${slotDir}, rgba(14,16,20,0.88) 0%, rgba(14,16,20,0.58) 48%, rgba(14,16,20,0.14) 100%)`;

  const bgPosition =
    variant === "hero"
      ? "68% 22%"
      : variant === "spotlight"
        ? "72% 20%"
        : variant === "podium"
          ? "50% 18%"
          : variant === "split-left"
            ? "38% 20%"
            : variant === "split-right"
              ? "62% 20%"
              : align === "left"
                ? "74% 20%"
                : "26% 20%";

  const bgClass =
    variant === "hero"
      ? "opacity-95"
      : variant === "spotlight"
        ? "opacity-88"
        : variant === "podium"
          ? "opacity-95"
          : variant === "split-left" || variant === "split-right"
            ? "opacity-85"
            : `${align === "right" ? "scale-x-[-1]" : ""} ${
                dimmed ? "grayscale opacity-30" : tone === "ruby" ? "opacity-75" : "opacity-82"
              }`;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden select-none" aria-hidden="true">
      {splashUrl ? (
        <div
          role="presentation"
          style={{
            backgroundImage: `url("${splashUrl}")`,
            backgroundPosition: bgPosition,
            backgroundSize: "cover",
          }}
          className={`h-full w-full transition-transform duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] ${
            hoverZoom ? "group-hover:scale-[1.06]" : ""
          } ${bgClass}`}
        />
      ) : (
        <div className="h-full w-full bg-gradient-to-br from-[#111827] via-[#0B0F1A] to-[#05070B]" />
      )}

      <div className="absolute inset-0" style={{ background: scrimGradient }} />
    </div>
  );
});

/**
 * Tall vertical Riot Loading-Screen Art backdrop (308x560 native aspect) for Podium & Showcase Bento Cards.
 */
export const ChampLoadingBackdrop = memo(function ChampLoadingBackdrop({
  name,
  ddKey,
  hoverZoom = true,
}: {
  name: string;
  ddKey?: string;
  hoverZoom?: boolean;
}) {
  const [fallbackStep, setFallbackStep] = useState<0 | 1 | 2>(0);

  useEffect(() => {
    setFallbackStep(0);
  }, [name, ddKey]);

  const rawUrl =
    fallbackStep === 0
      ? getChampionLoadingUrl(name, ddKey)
      : fallbackStep === 1
        ? getChampionCenteredSplashUrl(name, ddKey)
        : null;
  const url = rawUrl && rawUrl.trim().length > 0 ? rawUrl : null;

  useEffect(() => {
    if (!url || typeof window === "undefined") return;
    let cancelled = false;
    const probe = new window.Image();
    probe.onerror = () => {
      if (!cancelled) setFallbackStep((s) => (s < 2 ? ((s + 1) as 1 | 2) : 2));
    };
    probe.src = url;
    return () => {
      cancelled = true;
    };
  }, [url]);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden select-none" aria-hidden="true">
      {url ? (
        <div
          role="presentation"
          style={{
            backgroundImage: `url("${url}")`,
            backgroundPosition: "50% 14%",
            backgroundSize: "cover",
          }}
          className={`h-full w-full transition-transform duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] ${
            hoverZoom ? "group-hover:scale-[1.07]" : ""
          }`}
        />
      ) : (
        <div className="h-full w-full bg-gradient-to-b from-[#172033] to-[#080B12]" />
      )}
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(5,7,11,0.08) 0%, rgba(5,7,11,0.22) 45%, rgba(5,7,11,0.88) 82%, rgba(5,7,11,0.97) 100%)",
        }}
      />
    </div>
  );
});
