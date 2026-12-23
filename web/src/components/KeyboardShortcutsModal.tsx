"use client";

import React, { useEffect } from "react";
import { Keyboard, X } from "lucide-react";
import { t } from "@/lib/i18n";
import type { Locale } from "@/lib/types";

interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
  locale: Locale;
}

/**
 * Linear / Chess.com-style 1-page Keyboard Shortcuts Cheatsheet (opened via `?` key or header/breadcrumb hint).
 */
export function KeyboardShortcutsModal({
  open,
  onClose,
  locale,
}: KeyboardShortcutsModalProps) {
  const isTr = locale === "tr";

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const navShortcuts: Array<[string[], string]> = [
    [["1"], isTr ? "Hazırlık (60sn Brifing)" : "Go to Prep (60s Brief)"],
    [["2"], isTr ? "Bo5 Seri Planı" : "Go to Bo5 Series Plan"],
    [["3"], isTr ? "Canlı Draft Kokpiti" : "Go to Live Draft Cockpit"],
    [["4"], isTr ? "Kanıt & 2026 Backtest" : "Go to Proof & 2026 Backtest"],
    [["Ctrl", "K"], isTr ? "Küresel Arama (Takım / Oyuncu / Maç)" : "Global Omni-Search (Teams / Players / Matches)"],
    [["Alt", "←"], isTr ? "Önceki ekrana geri dön (Tarayıcı Geri)" : "Go back to previous screen (Browser Back)"],
    [["?"], isTr ? "Bu kısayol penceresini aç / kapat" : "Toggle this keyboard shortcuts sheet"],
    [["Esc"], isTr ? "Açık pencere veya çekmeceyi kapat" : "Close open modal or drawer"],
  ];

  const draftShortcuts: Array<[string[], string]> = [
    [["/"], isTr ? "Canlı Draft şampiyon aramasına odaklan" : "Focus Live Draft champion search"],
    [["Enter"], isTr ? "Aramadaki ilk açık şampiyonu kilitle" : "Lock first matching open champion"],
    [["Ctrl", "Z"], isTr ? "Son hamleyi Geri Al (Undo)" : "Undo last draft action"],
    [["Ctrl", "Y"], isTr ? "Geri alınan hamleyi İleri Al (Redo)" : "Redo undone draft action"],
    [["Backspace"], isTr ? "Seçili dolu slotu temizle" : "Clear selected filled slot"],
    [["←", "→"], isTr ? "Pro Maç Tekrarında tur değiştir" : "Step turns in Pro Match Replay / Proof"],
  ];

  const renderGroup = (title: string, rows: Array<[string[], string]>) => (
    <div className="space-y-2">
      <div className="font-mono text-[10.5px] font-bold uppercase tracking-wider text-[#7DD3FC]">
        {title}
      </div>
      <div className="space-y-1.5">
        {rows.map(([keys, desc], idx) => (
          <div
            key={idx}
            className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2 text-[12px]"
          >
            <span className="text-[#E2E8F0]">{desc}</span>
            <span className="inline-flex items-center gap-1 shrink-0">
              {keys.map((k) => (
                <kbd
                  key={k}
                  className="rounded-md border border-white/15 bg-black/55 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-white shadow-inner"
                >
                  {k}
                </kbd>
              ))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm print:hidden"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, "shortcuts_title")}
    >
      <div
        className="w-full max-w-[740px] rounded-[26px] border border-white/15 bg-[#080D1A] p-5 sm:p-6 shadow-[0_32px_84px_-16px_rgba(0,0,0,0.96)] space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#38BDF8]/15 border border-[#38BDF8]/30 text-[#7DD3FC]">
              <Keyboard className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-[18px] font-bold text-white leading-tight">
                {t(locale, "shortcuts_title")}
              </h2>
              <p className="text-[11.5px] text-[#94A3B8]">{t(locale, "shortcuts_sub")}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(locale, "close_drawer")}
            className="rounded-xl border border-white/10 bg-white/[0.04] p-1.5 text-[#94A3B8] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {renderGroup(isTr ? "Gezinme & Arama" : "Navigation & Search", navShortcuts)}
          {renderGroup(isTr ? "Canlı Draft & Maç Tekrarı" : "Live Draft & Match Replay", draftShortcuts)}
        </div>
      </div>
    </div>
  );
}
