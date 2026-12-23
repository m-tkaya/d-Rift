"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Play, X } from "lucide-react";
import type { ActiveWorkspace, Locale } from "@/lib/types";

export interface GuidedTourStep {
  id: string;
  workspace: ActiveWorkspace;
  selector: string;
  titleEn: string;
  titleTr: string;
  bodyEn: string;
  bodyTr: string;
}

export const GUIDED_TOUR_STEPS: GuidedTourStep[] = [
  {
    id: "prep-brief",
    workspace: "prep",
    selector: '[data-tour="prep-gameplan"]',
    titleEn: "1. 60-Second Opponent Brief",
    titleTr: "1. 60 Saniyelik Rakip Brifingi",
    bodyEn:
      "Start every match here: 5 plain-language coach calls (Ban, Protect, Side/Order, Early Game, Fearless) computed directly from 1,697 official GRID matches at $0 runtime cost.",
    bodyTr:
      "Her maça buradan başla: 1.697 resmi GRID maçından sıfır maliyetle üretilen 5 düz koç kararı (Yasakla, Koru, Taraf/Sıra, Erken Oyun, Fearless).",
  },
  {
    id: "prep-evidence",
    workspace: "prep",
    selector: '[data-tour="prep-evidence-chip"]',
    titleEn: "2. Click Any Evidence Chip for Match Receipts",
    titleTr: "2. Her Kanıt Çipine Tıkla, Maç Kaydını Gör",
    bodyEn:
      "Zero black-box claims: every percentage links to its exact sample size (k/n), 90% Wilson confidence interval, and official match receipts drawer.",
    bodyTr:
      "Kara kutu yok: her oran kendi örneklem sayısı (k/n), %90 Wilson güven aralığı ve resmi maç kayıtları çekmecesine bağlıdır.",
  },
  {
    id: "plan-bo5",
    workspace: "plan",
    selector: '[data-tour="plan-autofill"]',
    titleEn: "3. Plan the Full Bo5 Fearless Series",
    titleTr: "3. Tüm Bo5 Fearless Serisini Planla",
    bodyEn:
      "Auto-fill Games 1–5 with zero Fearless conflicts, spot which opponent lane hits a comfort pool cliff by Game 4, and launch any game directly into Live Draft.",
    bodyTr:
      "1–5. maçları sıfır Fearless çakışmasıyla otomatik doldur, rakibin hangi koridorda Maç 4'te havuzunun daraldığını gör ve doğrudan Canlı Drafta geç.",
  },
  {
    id: "draft-ai",
    workspace: "draft",
    selector: '[data-tour="draft-ai-call"]',
    titleEn: "4. Decision-First #1 AI Call & Own-Pool Guard",
    titleTr: "4. Karar Odaklı #1 AI Çağrısı & Havuz Koruması",
    bodyEn:
      "Plain-language coaching rationale for your #1 Ban/Pick with 1-click lock, automatic protection against banning your own comfort pool, and collapsible factor details (with Enemy Next Move & Fearless Pressure right above).",
    bodyTr:
      "Tek tıkla kilitlenen düz koç dilinde #1 Ban/Seçim çağrısı, kendi konfor havuzunu yanlışlıkla yasaklamaya karşı koruma ve açılır model detayları (Rakibin Sıradaki Hamlesi & Fearless Baskısı hemen üst skorbordda).",
  },
  {
    id: "proof-replay",
    workspace: "proof",
    selector: '[data-tour="proof-replay"]',
    titleEn: "5. Replay a Real 2026 Pro Match Live",
    titleTr: "5. Gerçek 2026 Pro Maçını Canlı Oynat",
    bodyEn:
      "Press Play to watch d-Rift predict all 20 turns of an official LCS Playoff match causally — with live Top-5 hit tracking and full transparency on our honest win-model baseline.",
    bodyTr:
      "Oynat'a bas ve d-Rift'in gerçek bir LCS Playoff maçının 20 turunu nedensel olarak tahmin edişini canlı Top-5 isabet sayacıyla izle.",
  },
  {
    id: "stage-sheet",
    workspace: "prep",
    selector: '[data-tour="prep-print"]',
    titleEn: "6. Riot-Legal 1-Page Printable Stage Sheet",
    titleTr: "6. Riot Uyumlu 1 Sayfalık Sahne Kâğıdı",
    bodyEn:
      "Zero LCU hooks or screen-OCR cheats: print a crisp 1-page A4 coach brief with bans, protections, Fearless lockouts, and your pinned notes for LAN stage.",
    bodyTr:
      "LCU kancası veya ekran okuyucu yok: yasaklar, korumalar, Fearless kilitleri ve kendi notlarınla sahneye hazır 1 sayfalık A4 brifing yazdır.",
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
  locale,
}: GuidedTourProps) {
  const isTr = locale === "tr";
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<SpotlightRect | null>(null);

  const step = GUIDED_TOUR_STEPS[stepIdx] ?? GUIDED_TOUR_STEPS[0];

  // Reset to step 0 when freshly opened
  useEffect(() => {
    if (open) setStepIdx(0);
  }, [open]);

  // Navigate to step's workspace automatically
  useEffect(() => {
    if (!open || !step) return;
    if (workspace !== step.workspace) {
      onNavigateWorkspace(step.workspace);
    }
  }, [open, step, workspace, onNavigateWorkspace]);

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

  // Scroll with sticky top-dock clearance so highlighted cards never tuck under the header
  useEffect(() => {
    if (!open || !step) return;

    let rafId = 0;
    const timer = window.setTimeout(() => {
      const el = document.querySelector(step.selector) as HTMLElement | null;
      if (el) {
        const headerH =
          (document.querySelector("header")?.getBoundingClientRect().height ?? 72) + 20;
        const r = el.getBoundingClientRect();
        const needsScroll = r.top < headerH || r.bottom > window.innerHeight - 140;
        if (needsScroll) {
          const targetY = Math.max(0, window.scrollY + r.top - headerH);
          window.scrollTo({ top: targetY, behavior: "instant" as ScrollBehavior });
        }
      }
      rafId = window.requestAnimationFrame(() => {
        measureTarget();
      });
    }, 90);

    const onReflow = () => measureTarget();
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      window.clearTimeout(timer);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, step, workspace, measureTarget]);

  // Keyboard navigation: Esc closes, Left/Right step
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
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
    const spaceBelow = vh - (rect.top + rect.height);
    const spaceAbove = rect.top;

    let left = rect.left + rect.width / 2 - cardW / 2;
    left = Math.max(12, Math.min(vw - cardW - 12, left));

    if (spaceBelow >= 210) {
      return { top: rect.top + rect.height + 14, left, width: cardW };
    }
    if (spaceAbove >= 210) {
      return { bottom: vh - rect.top + 14, left, width: cardW };
    }
    return { bottom: 18, left, width: cardW };
  })();

  return (
    <div
      className="fixed inset-0 z-[70] print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={isTr ? "Rehberli Demo Turu" : "Guided Demo Tour"}
    >
      {/* Dimmed backdrop click closes tour */}
      <div
        className="absolute inset-0 bg-black/65"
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
        style={popoverStyle}
        className="fixed z-[75] rounded-2xl border border-white/18 bg-[#090E1B]/98 p-5 shadow-[0_28px_72px_-12px_rgba(0,0,0,0.96)] backdrop-blur-2xl space-y-3.5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-mono text-[10.5px] font-semibold text-[#7DD3FC]">
              <Play className="h-3 w-3" />
              <span>
                {isTr ? `Adım ${stepIdx + 1} / ${GUIDED_TOUR_STEPS.length}` : `Step ${stepIdx + 1} of ${GUIDED_TOUR_STEPS.length}`}
              </span>
            </div>
            <h3 className="font-display text-[16px] font-bold text-white leading-snug">
              {isTr ? step.titleTr : step.titleEn}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isTr ? "Turu kapat" : "Close tour"}
            className="rounded-lg p-1 text-[#94A3B8] hover:bg-white/[0.08] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-[13px] leading-relaxed text-[#CBD5E1]">
          {isTr ? step.bodyTr : step.bodyEn}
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
                <span>{isTr ? "Geri" : "Back"}</span>
              </button>
            )}
            {isLast ? (
              <button
                type="button"
                onClick={onClose}
                className="tactical-btn inline-flex items-center gap-1 rounded-xl bg-[#10B981] px-3.5 py-1.5 text-[12px] font-bold text-[#05070B] hover:bg-[#34D399] cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{isTr ? "Bitir" : "Finish"}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.min(GUIDED_TOUR_STEPS.length - 1, i + 1))}
                className="tactical-btn inline-flex items-center gap-1 rounded-xl bg-white px-3.5 py-1.5 text-[12px] font-bold text-[#05070B] hover:bg-[#F1F5F9] cursor-pointer"
              >
                <span>{isTr ? "İleri" : "Next"}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
