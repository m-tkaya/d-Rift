"use client";

import React, { useCallback, useId, useRef, useState } from "react";
import { getGlossaryEntry, type GlossaryTermId } from "@/lib/glossary";
import type { Locale } from "@/lib/types";

interface TermProps {
  id: GlossaryTermId;
  locale: Locale;
  children?: React.ReactNode;
  className?: string;
}

/**
 * Accessible inline glossary term with viewport-clamped hover + keyboard-focus tooltip.
 * Eliminates unexplained LoL / analytics jargon across primary coaching screens.
 */
export function Term({ id, children, className = "" }: TermProps) {
  const [open, setOpen] = useState(false);
  const [align, setAlign] = useState<"center" | "left" | "right">("center");
  const [below, setBelow] = useState(false);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tooltipId = useId();
  const entry = getGlossaryEntry(id);
  const title = entry.shortEn;
  const desc = entry.descEn;

  const openTooltip = useCallback(() => {
    if (typeof window !== "undefined" && triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      const centerX = r.left + r.width / 2;
      const halfTooltipW = 128; // w-60 (240px) / 2 + 8px margin
      if (centerX < halfTooltipW) setAlign("left");
      else if (window.innerWidth - centerX < halfTooltipW) setAlign("right");
      else setAlign("center");
      setBelow(r.top < 96);
    }
    setOpen(true);
  }, []);

  const posClass =
    align === "left"
      ? "left-0"
      : align === "right"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";
  const vertClass = below ? "top-full mt-2" : "bottom-full mb-2";

  return (
    <span
      ref={triggerRef}
      className={`relative inline-flex items-baseline ${className}`}
      onMouseEnter={openTooltip}
      onMouseLeave={() => setOpen(false)}
    >
      <span
        tabIndex={0}
        role="button"
        aria-describedby={open ? tooltipId : undefined}
        onFocus={openTooltip}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (open) setOpen(false);
            else openTooltip();
          }
        }}
        className="cursor-help border-b border-dotted border-current/45 hover:border-[#38BDF8] transition-colors"
      >
        {children ?? title}
      </span>

      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className={`pointer-events-none absolute ${vertClass} ${posClass} z-50 w-60 max-w-[calc(100vw-24px)] rounded-xl border border-white/15 bg-[#080C17]/98 px-3 py-2 text-left shadow-2xl backdrop-blur-xl`}
        >
          <span className="block text-[11px] font-semibold text-[#7DD3FC]">{title}</span>
          <span className="mt-0.5 block text-[11px] font-normal leading-relaxed text-[#CBD5E1] whitespace-normal">
            {desc}
          </span>
        </span>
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
  const [open, setOpen] = useState(false);
  const [align, setAlign] = useState<"center" | "left" | "right">("center");
  const [below, setBelow] = useState(false);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tooltipId = useId();
  const entry = getGlossaryEntry("pp");

  const openTooltip = useCallback(() => {
    if (typeof window !== "undefined" && triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      const centerX = r.left + r.width / 2;
      const halfTooltipW = 128;
      if (centerX < halfTooltipW) setAlign("left");
      else if (window.innerWidth - centerX < halfTooltipW) setAlign("right");
      else setAlign("center");
      setBelow(r.top < 96);
    }
    setOpen(true);
  }, []);

  const posClass =
    align === "left"
      ? "left-0"
      : align === "right"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";
  const vertClass = below ? "top-full mt-2" : "bottom-full mb-2";

  return (
    <span
      ref={triggerRef}
      className={`relative inline-flex items-baseline ${className}`}
      onMouseEnter={openTooltip}
      onMouseLeave={() => setOpen(false)}
    >
      <span
        tabIndex={insideButton ? undefined : 0}
        aria-describedby={open ? tooltipId : undefined}
        onFocus={insideButton ? undefined : openTooltip}
        onBlur={insideButton ? undefined : () => setOpen(false)}
        onKeyDown={
          insideButton
            ? undefined
            : (e) => {
                if (e.key === "Escape") setOpen(false);
              }
        }
        className="cursor-help border-b border-dotted border-current/45 hover:border-[#38BDF8] transition-colors"
      >
        pp
      </span>

      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className={`pointer-events-none absolute ${vertClass} ${posClass} z-50 w-60 max-w-[calc(100vw-24px)] rounded-xl border border-white/15 bg-[#080C17]/98 px-3 py-2 text-left font-sans normal-case tracking-normal shadow-2xl backdrop-blur-xl`}
        >
          <span className="block text-[11px] font-semibold text-[#7DD3FC]">{entry.shortEn}</span>
          <span className="mt-0.5 block text-[11px] font-normal leading-relaxed text-[#CBD5E1] whitespace-normal">
            {entry.descEn}
          </span>
        </span>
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
