"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Play, X } from "lucide-react";
import { useDialogFocusTrap } from "@/lib/use-dialog-focus-trap";
import type { ActiveWorkspace, Locale } from "@/lib/types";

export interface GuidedTourStep {
  id: string;
  workspace: ActiveWorkspace;
  selector: string;
  titleEn: string;
  bodyEn: string;
}

export const GUIDED_TOUR_STEPS: GuidedTourStep[] = [
  {
    id: "prep-brief",
    workspace: "prep",
    selector: '[data-tour="prep-gameplan"]',
    titleEn: "1. 60-Second Opponent Brief",
    bodyEn:
      "Start every match here: 5 plain-language coach calls (Ban, Protect, Side/Order, Early Game, Fearless) computed directly from 1,697 official GRID matches at $0 runtime cost.",
  },
  {
    id: "prep-evidence",
    workspace: "prep",
    selector: '[data-tour="prep-evidence-chip"]',
    titleEn: "2. Click Any Evidence Chip for the Breakdown",
    bodyEn:
      "Zero black-box claims: every percentage links to its exact sample size (k/n), 90% Wilson confidence interval, and an aggregate breakdown by map side and patch.",
  },
  {
    id: "plan-bo5",
    workspace: "plan",
    selector: '[data-tour="plan-autofill"]',
    titleEn: "3. Plan the Full Bo5 Fearless Series",
    bodyEn:
      "Auto-fill Games 1–5 with zero Fearless conflicts, spot which opponent lane hits a comfort pool cliff by Game 4, and launch any game directly into Live Draft.",
  },
  {
    id: "draft-ai",
    workspace: "draft",
    selector: '[data-tour="draft-ai-call"]',
    titleEn: "4. Decision-First #1 AI Call & Own-Pool Guard",
    bodyEn:
      "Plain-language coaching rationale for your #1 Ban/Pick with 1-click lock, automatic protection against banning your own comfort pool, and collapsible factor details (with Enemy Next Move & Fearless Pressure right above).",
  },
  {
    id: "proof-replay",
    workspace: "proof",
    selector: '[data-tour="proof-replay"]',
    titleEn: "5. Replay a Real 2026 Pro Match Live",
    bodyEn:
      "Press Play to watch d-Rift predict all 20 turns of an official LCS Playoff match causally — with live Top-5 hit tracking and full transparency on our honest win-model baseline.",
  },
  {
    id: "stage-sheet",
    workspace: "prep",
    selector: '[data-tour="prep-print"]',
    titleEn: "6. Riot-Legal 1-Page Printable Stage Sheet",
    bodyEn:
      "Zero LCU hooks or screen-OCR cheats: open Stage Whiteboard (or Tools → Print Stage Sheet) to print a crisp 1-page A4 coach brief with bans, protections, Fearless lockouts, and your pinned notes for LAN stage.",
  },
];

interface GuidedTourProps {
  open: boolean;
  onClose: () => void;
  workspace: ActiveWorkspace;
  onNavigateWorkspace: (ws: ActiveWorkspace) => void;
  locale: Locale;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Zero-dependency 6-step Interactive Guided Tour (FR-10 / P0-4).
 * Uses `getBoundingClientRect` spotlighting, honors `Esc`, arrow keys, and `prefers-reduced-motion`.
 */
export function GuidedTour({
  open,
  onClose,
  workspace,
  onNavigateWorkspace,
}: GuidedTourProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  useDialogFocusTrap(open, popoverRef);

  const step = GUIDED_TOUR_STEPS[stepIdx] ?? GUIDED_TOUR_STEPS[0];

  // Always start cleanly from Step 1 when freshly opened (false -> true) so clicking Demo from Proof doesn't drop users onto Step 5
  const prevOpenRef = useRef(false);
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setStepIdx(0);
    }
    prevOpenRef.current = open;
  }, [open]);

  // Navigate to step's workspace automatically when tour opens or step changes
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  useEffect(() => {
    if (!open || !step) return;
    if (workspaceRef.current !== step.workspace) {
      onNavigateWorkspace(step.workspace);
    }
  }, [open, step, onNavigateWorkspace]);

  const measureTarget = useCallback(() => {
    if (!open || !step || typeof window === "undefined") return;
    const el = document.querySelector(step.selector) as HTMLElement | null;
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const pad = 8;
    setRect({
      top: Math.max(8, r.top - pad),
      left: Math.max(8, r.left - pad),
      width: Math.min(window.innerWidth - 16, r.width + pad * 2),
      height: Math.min(window.innerHeight - 16, r.height + pad * 2),
    });
  }, [open, step]);

  // Scroll with sticky top-dock clearance — retry cleanly while lazy dynamic chunks (Bo5 / Proof) mount!
  useEffect(() => {
    if (!open || !step) return;
    setRect(null);

    let cancelled = false;
    let attempts = 0;
    let retryTimer = 0;
    let raf1 = 0;

    const locateAndScroll = () => {
      if (cancelled) return;
      const el = document.querySelector(step.selector) as HTMLElement | null;
      const r = el?.getBoundingClientRect();
      if (!el || !r || r.height < 4) {
        if (attempts < 24) {
          attempts += 1;
          retryTimer = window.setTimeout(locateAndScroll, 110);
        }
        return;
      }
      const headerH =
        (document.querySelector("header")?.getBoundingClientRect().height ?? 72) + 20;
      const needsScroll = r.top < headerH || r.bottom > window.innerHeight - 140;
      if (needsScroll) {
        const targetY = Math.max(0, window.scrollY + r.top - headerH);
        window.scrollTo({ top: targetY, behavior: "instant" as ScrollBehavior });
      }
      raf1 = window.requestAnimationFrame(() => {
        if (!cancelled) measureTarget();
      });
    };

    retryTimer = window.setTimeout(locateAndScroll, 120);

    const onReflow = () => measureTarget();
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      window.cancelAnimationFrame(raf1);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, step, workspace, measureTarget]);

  // Keyboard navigation: Esc closes, Left/Right step
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setStepIdx((i) => (i < GUIDED_TOUR_STEPS.length - 1 ? i + 1 : i));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setStepIdx((i) => (i > 0 ? i - 1 : i));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !step) return null;

  const isFirst = stepIdx === 0;
  const isLast = stepIdx === GUIDED_TOUR_STEPS.length - 1;

  // Compute safe popover position so it never clips off-screen on desktop or mobile
  const popoverStyle: React.CSSProperties = (() => {
    if (typeof window === "undefined" || !rect) {
      return {
        bottom: 24,
        left: "50%",
        transform: "translateX(-50%)",
      };
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = Math.min(380, vw - 24);
    const estCardH = vw < 480 ? 290 : 225;
    const spaceBelow = vh - (rect.top + rect.height);
    const spaceAbove = rect.top;

    let left = rect.left + rect.width / 2 - cardW / 2;
    left = Math.max(12, Math.min(vw - cardW - 12, left));

    if (spaceBelow >= estCardH + 20) {
      return {
        top: Math.min(vh - estCardH - 12, rect.top + rect.height + 14),
        left,
        width: cardW,
        maxHeight: vh - 24,
      };
    }
    if (spaceAbove >= estCardH + 20) {
      return {
        bottom: Math.min(vh - 12, vh - rect.top + 14),
        left,
        width: cardW,
        maxHeight: vh - 24,
      };
    }
    // Dock cleanly in bottom-right corner on desktop so wide spotlighted grids stay unobstructed
    if (vw >= 900) {
      return { bottom: 16, right: 16, width: cardW, maxHeight: vh - 28 };
    }
    return { bottom: 14, left, width: cardW, maxHeight: vh - 28 };
  })();

  return (
    <div
      className="fixed inset-0 z-[70] print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Guided Demo Tour"
    >
      {/* Dimmed backdrop click closes tour — avoid double-dimming when spotlight shadow is active */}
      <div
        className={`absolute inset-0 ${rect ? "bg-transparent" : "bg-black/65"}`}
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Crisp spotlight frame around the active element */}
      {rect && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-2xl ring-2 ring-[#38BDF8] shadow-[0_0_0_9999px_rgba(3,6,12,0.68),0_0_32px_rgba(56,189,248,0.45)] transition-[top,left,width,height] duration-200"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }}
        />
      )}

      {/* Floating Tour Explanation Card */}
      <div
        ref={popoverRef}
        style={popoverStyle}
        className="obsidian-stage fixed z-[75] rounded-2xl !border-white/18 !bg-[#090E1B]/98 p-5 shadow-[0_28px_72px_-12px_rgba(0,0,0,0.96)] backdrop-blur-2xl space-y-3.5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-mono text-[10.5px] font-semibold text-[#7DD3FC]">
              <Play className="h-3 w-3" />
              <span>
                Step {stepIdx + 1} of {GUIDED_TOUR_STEPS.length}
              </span>
            </div>
            <h3 className="font-display text-[16px] font-bold text-white leading-snug">
              {step.titleEn}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tour"
            className="rounded-lg p-1 text-[#94A3B8] hover:bg-white/[0.08] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-[13px] leading-relaxed text-[#CBD5E1]">
          {step.bodyEn}
        </p>

        {/* Progress dots + controls */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5">
            {GUIDED_TOUR_STEPS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Step ${idx + 1}`}
                onClick={() => setStepIdx(idx)}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  idx === stepIdx ? "w-5 bg-[#38BDF8]" : "w-1.5 bg-white/25 hover:bg-white/50"
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {!isFirst && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                className="tactical-btn inline-flex items-center gap-1 rounded-xl border border-white/[0.12] bg-white/[0.05] px-3 py-1.5 text-[12px] font-medium text-[#E2E8F0] hover:bg-white/[0.1] cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
            )}
            {isLast ? (
              <button
                type="button"
                onClick={onClose}
                className="tactical-btn inline-flex items-center gap-1 rounded-xl bg-[#10B981] px-3.5 py-1.5 text-[12px] font-bold text-[#05070B] hover:bg-[#34D399] cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Finish</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.min(GUIDED_TOUR_STEPS.length - 1, i + 1))}
                className="tactical-btn inline-flex items-center gap-1 rounded-xl bg-white px-3.5 py-1.5 text-[12px] font-bold text-[#05070B] hover:bg-[#F1F5F9] cursor-pointer"
              >
                <span>Next</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
