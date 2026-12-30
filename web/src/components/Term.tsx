"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getGlossaryEntry, type GlossaryTermId } from "@/lib/glossary";
import type { Locale } from "@/lib/types";

interface TooltipCoords {
  left: number;
  top: number;
  placement: "top" | "bottom";
}

const TOOLTIP_WIDTH = 240; // w-60
const VIEWPORT_PAD = 12;

function computeFixedTooltipCoords(el: HTMLElement): TooltipCoords {
  const r = el.getBoundingClientRect();
  const vw = window.innerWidth;
  const maxW = Math.min(TOOLTIP_WIDTH, vw - VIEWPORT_PAD * 2);
  const rawLeft = r.left + r.width / 2 - maxW / 2;
  const left = Math.max(VIEWPORT_PAD, Math.min(rawLeft, vw - maxW - VIEWPORT_PAD));
  const placement: "top" | "bottom" = r.top < 185 ? "bottom" : "top";
  const top = placement === "bottom" ? r.bottom + 8 : r.top - 8;
  return { left, top, placement };
}

function GlossaryTooltipPortal({
  id,
  title,
  desc,
  coords,
}: {
  id: string;
  title: string;
  desc: string;
  coords: TooltipCoords;
}) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <span
      id={id}
      role="tooltip"
      style={{
        position: "fixed",
        left: `${coords.left}px`,
        top: `${coords.top}px`,
        transform: coords.placement === "top" ? "translateY(-100%)" : "none",
      }}
      className="pointer-events-none z-[120] w-60 max-w-[calc(100vw-24px)] rounded-xl border border-white/15 bg-[#080C17]/98 px-3 py-2 text-left font-sans normal-case tracking-normal shadow-2xl backdrop-blur-xl"
    >
      <span className="block text-[11px] font-semibold text-[#7DD3FC]">{title}</span>
      <span className="mt-0.5 block text-[11px] font-normal leading-relaxed text-[#CBD5E1] whitespace-normal">
        {desc}
      </span>
    </span>,
    document.body
  );
}

interface TermProps {
  id: GlossaryTermId;
  locale: Locale;
  children?: React.ReactNode;
  className?: string;
}

/**
 * Accessible inline glossary term with portal-rendered, viewport-clamped hover + keyboard-focus tooltip.
 * Never clips inside `overflow-hidden` or horizontally scrolling containers.
 */
export function Term({ id, children, className = "" }: TermProps) {
  const [coords, setCoords] = useState<TooltipCoords | null>(null);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tooltipId = useId();
  const entry = getGlossaryEntry(id);
  const title = entry.shortEn;
  const desc = entry.descEn;

  const openTooltip = useCallback(() => {
    if (typeof window !== "undefined" && triggerRef.current) {
      setCoords(computeFixedTooltipCoords(triggerRef.current));
    }
  }, []);

  const closeTooltip = useCallback(() => setCoords(null), []);

  useEffect(() => {
    if (!coords) return;
    window.addEventListener("scroll", closeTooltip, true);
    window.addEventListener("wheel", closeTooltip, { passive: true });
    window.addEventListener("touchmove", closeTooltip, { passive: true });
    window.addEventListener("resize", closeTooltip);
    return () => {
      window.removeEventListener("scroll", closeTooltip, true);
      window.removeEventListener("wheel", closeTooltip);
      window.removeEventListener("touchmove", closeTooltip);
      window.removeEventListener("resize", closeTooltip);
    };
  }, [coords, closeTooltip]);

  return (
    <span
      ref={triggerRef}
      className={`relative inline-flex items-baseline ${className}`}
      onMouseEnter={openTooltip}
      onMouseLeave={closeTooltip}
    >
      <span
        tabIndex={0}
        role="button"
        aria-describedby={coords ? tooltipId : undefined}
        onFocus={openTooltip}
        onBlur={closeTooltip}
        onKeyDown={(e) => {
          if (e.key === "Escape") closeTooltip();
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (coords) closeTooltip();
            else openTooltip();
          }
        }}
        className="cursor-help border-b border-dotted border-current/45 hover:border-[#38BDF8] transition-colors"
      >
        {children ?? title}
      </span>

      {coords && (
        <GlossaryTooltipPortal id={tooltipId} title={title} desc={desc} coords={coords} />
      )}
    </span>
  );
}

/**
 * Compact hover tooltip for `pp` (percentage points) that safely works both standalone
 * and inside `<button>` cards (set `insideButton` to avoid nested interactive roles).
 */
export function Pp({
  insideButton = false,
  className = "",
}: {
  insideButton?: boolean;
  className?: string;
}) {
  const [coords, setCoords] = useState<TooltipCoords | null>(null);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tooltipId = useId();
  const entry = getGlossaryEntry("pp");

  const openTooltip = useCallback(() => {
    if (typeof window !== "undefined" && triggerRef.current) {
      setCoords(computeFixedTooltipCoords(triggerRef.current));
    }
  }, []);

  const closeTooltip = useCallback(() => setCoords(null), []);

  useEffect(() => {
    if (!coords) return;
    window.addEventListener("scroll", closeTooltip, true);
    window.addEventListener("wheel", closeTooltip, { passive: true });
    window.addEventListener("touchmove", closeTooltip, { passive: true });
    window.addEventListener("resize", closeTooltip);
    return () => {
      window.removeEventListener("scroll", closeTooltip, true);
      window.removeEventListener("wheel", closeTooltip);
      window.removeEventListener("touchmove", closeTooltip);
      window.removeEventListener("resize", closeTooltip);
    };
  }, [coords, closeTooltip]);

  return (
    <span
      ref={triggerRef}
      className={`relative inline-flex items-baseline ${className}`}
      onMouseEnter={openTooltip}
      onMouseLeave={closeTooltip}
    >
      <span
        tabIndex={insideButton ? undefined : 0}
        aria-describedby={coords ? tooltipId : undefined}
        onFocus={insideButton ? undefined : openTooltip}
        onBlur={insideButton ? undefined : closeTooltip}
        onKeyDown={
          insideButton
            ? undefined
            : (e) => {
                if (e.key === "Escape") closeTooltip();
              }
        }
        className="cursor-help border-b border-dotted border-current/45 hover:border-[#38BDF8] transition-colors"
      >
        pp
      </span>

      {coords && (
        <GlossaryTooltipPortal
          id={tooltipId}
          title={entry.shortEn}
          desc={entry.descEn}
          coords={coords}
        />
      )}
    </span>
  );
}

export function SignedPp({
  value,
  decimals = 1,
  zeroThreshold = 0.005,
  insideButton = false,
}: {
  value: number;
  decimals?: number;
  zeroThreshold?: number;
  insideButton?: boolean;
}) {
  const num =
    Math.abs(value) < zeroThreshold
      ? (0).toFixed(decimals)
      : `${value > 0 ? "+" : ""}${value.toFixed(decimals)}`;
  return (
    <>
      {num}
      <Pp insideButton={insideButton} />
    </>
  );
}
