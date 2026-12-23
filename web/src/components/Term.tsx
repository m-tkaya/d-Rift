"use client";

import React, { useId, useState } from "react";
import { getGlossaryEntry, type GlossaryTermId } from "@/lib/glossary";
import type { Locale } from "@/lib/types";

interface TermProps {
  id: GlossaryTermId;
  locale: Locale;
  children?: React.ReactNode;
  className?: string;
}

/**
 * Accessible inline glossary term with crisp hover + keyboard-focus tooltip.
 * Eliminates unexplained LoL / analytics jargon across primary coaching screens.
 */
export function Term({ id, locale, children, className = "" }: TermProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();
  const entry = getGlossaryEntry(id);
  const title = locale === "tr" ? entry.shortTr : entry.shortEn;
  const desc = locale === "tr" ? entry.descTr : entry.descEn;

  return (
    <span
      className={`relative inline-flex items-baseline ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <span
        tabIndex={0}
        role="button"
        aria-describedby={open ? tooltipId : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        className="cursor-help border-b border-dotted border-white/40 hover:border-[#38BDF8] hover:text-white transition-colors"
      >
        {children ?? title}
      </span>

      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 w-60 -translate-x-1/2 rounded-xl border border-white/15 bg-[#080C17]/98 px-3 py-2 text-left shadow-2xl backdrop-blur-xl"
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
