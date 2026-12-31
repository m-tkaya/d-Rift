"use client";

import React, { useMemo, useRef, useState } from "react";
import { ClipboardPaste, Download, FileUp, Plus, Radar, ShieldAlert, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { ChampAvatar } from "./ChampAvatar";
import { PastePoolsModal } from "./PastePoolsModal";
import { ROLES } from "@/lib/draft-engine";
import { roleLabel, t } from "@/lib/i18n";
import {
  downloadCsvFile,
  getScrimIntelCsvTemplate,
  parseScrimIntelCsv,
  type ScrimIntelEntry,
  type ScrimThreatLevel,
} from "@/lib/pro-coach";
import { getChampionAliases, scoreEntityMatch } from "@/lib/search-engine";
import type {
  DraftModelBundle,
  Locale,
  PlayerProfile,
  Role,
  TeamDossier,
} from "@/lib/types";

export interface NewScrimIntelInput {
  teamId: string;
  teamName: string;
  playerName: string;
  role: Role;
  champion: string;
  threat: ScrimThreatLevel;
  note?: string;
}

interface ScrimIntelBarProps {
  oppTeam: TeamDossier;
  oppLineup: Record<Role, PlayerProfile>;
  entries: ScrimIntelEntry[];
  onAdd: (entry: NewScrimIntelInput) => void;
  onAddBatch?: (entries: NewScrimIntelInput[]) => void;
  onDelete: (id: string) => void;
  model: DraftModelBundle;
  locale: Locale;
  compact?: boolean;
}

/**
 * $0 Local Scrim / SoloQ Pocket-Pick Override Bar.
 * Lets a pro coach inject private scrim/SoloQ reads (e.g. "Saint practicing Aurora — Must-Ban")
 * that immediately feed Prep Brief, Live Draft AI calls, Enemy Next Move, and Printable Stage Sheet.
 */
export function ScrimIntelBar({
  oppTeam,
  oppLineup,
  entries,
  onAdd,
  onAddBatch,
  onDelete,
  model,
  locale,
  compact = false,
}: ScrimIntelBarProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [csvText, setCsvText] = useState("");
  const [selectedRole, setSelectedRole] = useState<Role>("mid");
  const [champQuery, setChampQuery] = useState("");
  const [selectedChamp, setSelectedChamp] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [threat, setThreat] = useState<ScrimThreatLevel>("must_ban");
  const [note, setNote] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const csvFileInputRef = useRef<HTMLInputElement>(null);

  const csvPreview = useMemo(() => {
    if (!csvOpen || !csvText.trim()) return null;
    return parseScrimIntelCsv({ csvText, model, oppLineup, locale });
  }, [csvOpen, csvText, model, oppLineup, locale]);

  const handleImportCsv = () => {
    const parsed = parseScrimIntelCsv({ csvText, model, oppLineup, locale });
    if (parsed.rows.length === 0) {
      toast.error(parsed.errors[0] ?? "No valid scrim rows found in CSV.");
      return;
    }
    const batch: NewScrimIntelInput[] = parsed.rows.map((r) => ({
      teamId: oppTeam.team_id,
      teamName: oppTeam.team_name,
      playerName: r.playerName,
      role: r.role,
      champion: r.champion,
      threat: r.threat,
      note: r.note,
    }));
    if (onAddBatch) {
      onAddBatch(batch);
    } else {
      for (const item of batch) onAdd(item);
    }
    setCsvText("");
    setCsvOpen(false);
    const errSuffix = parsed.errors.length > 0 ? ` (${parsed.errors.length} row(s) skipped)` : "";
    toast.success(
      `Imported ${batch.length} scrim read${batch.length === 1 ? "" : "s"} for ${oppTeam.team_name}${errSuffix} — Live Draft synced`,
      { duration: 2800 }
    );
  };

  const handleCsvFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 256 * 1024) {
      toast.error("CSV file exceeds 256 KB safety limit.");
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      setCsvText(content);
    };
    reader.onerror = () => {
      toast.error("Could not read CSV file.");
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const selectedPlayer = oppLineup[selectedRole];

  const champMatches = useMemo(() => {
    const q = champQuery.trim();
    const all = Object.values(model.champions);
    if (!q) {
      return [...all]
        .sort((a, b) => {
          const aRoleFit = (a.active_role_probs[selectedRole] ?? 0) >= 0.16 ? 1 : 0;
          const bRoleFit = (b.active_role_probs[selectedRole] ?? 0) >= 0.16 ? 1 : 0;
          if (aRoleFit !== bRoleFit) return bRoleFit - aRoleFit;
          return b.patch_presence - a.patch_presence;
        })
        .slice(0, 8);
    }
    return all
      .map((c) => ({
        c,
        score: scoreEntityMatch(q, c.name, getChampionAliases(c.name)).score,
      }))
      .filter((x) => x.score >= 54)
      .sort((a, b) => b.score - a.score || b.c.patch_presence - a.c.patch_presence)
      .slice(0, 8)
      .map((x) => x.c);
  }, [champQuery, model.champions, selectedRole]);

  const resolvedChamp = useMemo(() => {
    if (selectedChamp && model.champions[selectedChamp]) return selectedChamp;
    const exact = Object.keys(model.champions).find(
      (k) => k.toLowerCase() === champQuery.trim().toLowerCase()
    );
    if (exact) return exact;
    if (champQuery.trim().length >= 2 && champMatches.length > 0) return champMatches[0].name;
    return "";
  }, [selectedChamp, champQuery, champMatches, model.champions]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvedChamp) {
      toast.error("Please pick a valid champion.");
      return;
    }
    const playerName = selectedPlayer?.player_name ?? roleLabel(selectedRole, locale);
    onAdd({
      teamId: oppTeam.team_id,
      teamName: oppTeam.team_name,
      playerName,
      role: selectedRole,
      champion: resolvedChamp,
      threat,
      note,
    });
    setChampQuery("");
    setSelectedChamp("");
    setNote("");
    setDropdownOpen(false);
    setFormOpen(false);
    toast.success(
      `Scrim intel flagged: ${playerName} · ${resolvedChamp} (Live Draft & Stage Sheet synced)`,
      { duration: 2400 }
    );
  };

  return (
    <div
      className={
        compact
          ? "rounded-xl border border-[#A78BFA]/25 bg-[#0D0A1A]/85 px-3.5 py-2.5 space-y-2.5"
          : "border-t border-white/[0.07] bg-[#A78BFA]/[0.03] px-5 py-3 sm:px-6 space-y-2.5"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#A78BFA]/30 bg-[#A78BFA]/15 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-[#DDD6FE]">
            <Radar className="h-3 w-3 text-[#C4B5FD]" />
            <span>{t(locale, "scrim_intel_badge")}</span>
            {entries.length > 0 && (
              <span className="rounded bg-[#A78BFA]/25 px-1 font-mono text-[10px] text-white">
                {entries.length}
              </span>
            )}
          </span>

          {entries.length === 0 ? (
            <span className="text-[11.5px] text-[#94A3B8]">
              {t(locale, "scrim_empty_hint")}
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              {entries.map((entry) => (
                <span
                  key={entry.id}
                  title={entry.note || undefined}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11.5px] ${
                    entry.threat === "must_ban"
                      ? "border-[#F43F5E]/40 bg-[#F43F5E]/14 text-[#FECDD3]"
                      : "border-[#A78BFA]/35 bg-[#A78BFA]/14 text-[#EDE9FE]"
                  }`}
                >
                  <ChampAvatar
                    name={entry.champion}
                    ddKey={model.champions[entry.champion]?.dd_key}
                    size="xs"
                    className="!h-4 !w-4"
                  />
                  <span className="font-semibold text-white">{entry.champion}</span>
                  <span className="text-[10.5px] opacity-85">
                    {entry.playerName} ({roleLabel(entry.role, locale)})
                  </span>
                  <span
                    className={`rounded px-1 py-px text-[9px] font-bold uppercase ${
                      entry.threat === "must_ban"
                        ? "bg-[#F43F5E]/30 text-white"
                        : "bg-white/10 text-[#DDD6FE]"
                    }`}
                  >
                    {entry.threat === "must_ban"
                      ? t(locale, "scrim_must_ban")
                      : t(locale, "scrim_watch")}
                  </span>
                  {entry.note && (
                    <span className="hidden md:inline max-w-[160px] truncate text-[10.5px] text-[#CBD5E1]">
                      · {entry.note}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => onDelete(entry.id)}
                    aria-label="Remove scrim intel"
                    className="ml-0.5 rounded p-0.5 text-white/60 hover:text-[#FB7185] cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 max-w-full">
          <button
            type="button"
            data-testid="scrim-paste-pools-btn"
            onClick={() => {
              setFormOpen(false);
              setCsvOpen(false);
              setPasteOpen(true);
            }}
            className="tactical-btn inline-flex items-center gap-1 rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-1 text-[11.5px] font-semibold text-[#0369A1] hover:bg-[#E0F2FE] cursor-pointer shrink-0"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            <span>Paste Pools</span>
          </button>

          <button
            type="button"
            data-testid="scrim-csv-import-toggle"
            onClick={() => {
              setCsvOpen((v) => {
                const next = !v;
                if (next) setFormOpen(false);
                return next;
              });
            }}
            className={`tactical-btn inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer shrink-0 ${
              csvOpen
                ? "border-white/25 bg-white/12 text-white"
                : "border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#BAE6FD] hover:bg-[#38BDF8]/22 hover:text-white"
            }`}
          >
            {csvOpen ? <X className="h-3.5 w-3.5" /> : <FileUp className="h-3.5 w-3.5" />}
            <span>{csvOpen ? "Close CSV" : "Import Scrim CSV"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setFormOpen((v) => {
                const next = !v;
                if (next) setCsvOpen(false);
                return next;
              });
              window.setTimeout(() => inputRef.current?.focus(), 40);
            }}
            className={`tactical-btn inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11.5px] font-semibold cursor-pointer shrink-0 ${
              formOpen
                ? "border-white/25 bg-white/12 text-white"
                : "border-[#A78BFA]/35 bg-[#A78BFA]/14 text-[#DDD6FE] hover:bg-[#A78BFA]/24 hover:text-white"
            }`}
          >
            {formOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            <span>{formOpen ? "Close" : t(locale, "scrim_add_btn")}</span>
          </button>
        </div>
      </div>

      {csvOpen && (
        <div
          data-testid="scrim-csv-import-panel"
          className="space-y-2.5 pt-2 border-t border-white/[0.08]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11.5px] text-[#CBD5E1]">
              Supports{" "}
              <code className="rounded bg-white/10 px-1 py-px font-mono text-[10.5px] text-[#7DD3FC]">
                champion,role,player,threat,note
              </code>{" "}
              or{" "}
              <code className="rounded bg-white/10 px-1 py-px font-mono text-[10.5px] text-[#7DD3FC]">
                role,player,champion,games,wins
              </code>{" "}
              (max 200 rows · formula-safe · alias &amp; typo aware)
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={csvFileInputRef}
                type="file"
                accept=".csv,text/csv,.txt"
                onChange={handleCsvFileChange}
                className="hidden"
                aria-label="Upload scrim CSV file"
              />
              <button
                type="button"
                onClick={() => csvFileInputRef.current?.click()}
                className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-[#E2E8F0] hover:bg-white/[0.12] cursor-pointer"
              >
                <Upload className="h-3 w-3" />
                <span>Upload .csv</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const tpl = getScrimIntelCsvTemplate(oppLineup);
                  setCsvText(tpl);
                  downloadCsvFile(tpl, `drift-scrim-template-${oppTeam.team_id}.csv`);
                  toast.info("Downloaded & loaded sample Scrim CSV template", { duration: 1800 });
                }}
                className="tactical-btn inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:bg-white/[0.12] cursor-pointer"
              >
                <Download className="h-3 w-3" />
                <span>Sample Template</span>
              </button>
            </div>
          </div>

          <textarea
            data-testid="scrim-csv-textarea"
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            aria-label="Paste Scrim CSV rows"
            placeholder={"champion,role,player,threat,note\nAurora,mid,Saint,must_ban,4-1 scrim block\nMonkeyKing,jungle,Inspired,watch,paired with Orianna"}
            className="w-full rounded-xl border border-white/[0.12] bg-black/50 px-3 py-2 font-mono text-[11.5px] text-white placeholder:text-[#64748B] focus:border-[#38BDF8] focus:outline-none"
          />

          {csvPreview && (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                  <span className="rounded bg-[#10B981]/15 border border-[#10B981]/35 px-2 py-0.5 font-bold text-[#6EE7B7]">
                    {csvPreview.rows.length} ready
                  </span>
                  {csvPreview.warnings.length > 0 && (
                    <span className="rounded bg-[#F59E0B]/15 border border-[#F59E0B]/35 px-2 py-0.5 font-semibold text-[#FDE68A]">
                      {csvPreview.warnings.length} warning{csvPreview.warnings.length === 1 ? "" : "s"}
                    </span>
                  )}
                  {csvPreview.errors.length > 0 && (
                    <span className="rounded bg-[#F43F5E]/15 border border-[#F43F5E]/35 px-2 py-0.5 font-semibold text-[#FDA4AF]">
                      {csvPreview.errors.length} skipped
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  data-testid="scrim-csv-import-submit"
                  disabled={csvPreview.rows.length === 0}
                  onClick={handleImportCsv}
                  className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#38BDF8] px-3 py-1.5 text-[11.5px] font-bold text-[#05070B] hover:bg-[#7DD3FC] disabled:opacity-40 cursor-pointer"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  <span>
                    Import {csvPreview.rows.length} {csvPreview.rows.length === 1 ? "Entry" : "Entries"}
                  </span>
                </button>
              </div>

              {csvPreview.warnings.slice(0, 3).map((w, wi) => (
                <div key={`csv-warn-${wi}`} className="text-[#FDE68A]">
                  Warning: {w}
                </div>
              ))}
              {csvPreview.errors.slice(0, 3).map((err, ei) => (
                <div key={`csv-err-${ei}`} className="text-[#FDA4AF]">
                  Error: {err}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-white/[0.06]"
        >
          {/* 1. Target Opponent Starter (Auto-binds role + playerName) */}
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-black/45 border border-white/[0.08] p-0.5">
            {ROLES.map((r) => {
              const pl = oppLineup[r];
              const active = selectedRole === r;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setSelectedRole(r)}
                  className={`rounded-lg px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                    active
                      ? "bg-[#A78BFA]/28 text-white font-semibold"
                      : "text-[#94A3B8] hover:text-white"
                  }`}
                >
                  <span className="font-mono text-[9.5px] opacity-75 mr-1">
                    {roleLabel(r, locale)}
                  </span>
                  <span>{pl?.player_name ?? r.toUpperCase()}</span>
                </button>
              );
            })}
          </div>

          {/* 2. Searchable Champion Picker (155 Champions + Aliases) */}
          <div className="relative w-44">
            <input
              ref={inputRef}
              id="scrim-intel-champion"
              name="scrim-intel-champion"
              type="text"
              value={champQuery}
              onFocus={() => setDropdownOpen(true)}
              onBlur={() => window.setTimeout(() => setDropdownOpen(false), 160)}
              onChange={(e) => {
                setChampQuery(e.target.value);
                setSelectedChamp("");
                setDropdownOpen(true);
              }}
              placeholder="Champion (e.g. Aurora)..."
              aria-label="Scrim champion"
              className="w-full rounded-xl border border-white/[0.12] bg-black/50 px-2.5 py-1.5 text-[12px] text-white placeholder:text-[#64748B] focus:border-[#A78BFA] focus:outline-none"
            />
            {dropdownOpen && champMatches.length > 0 && (
              <div className="absolute left-0 top-full z-50 mt-1 w-56 rounded-xl border border-white/15 bg-[#0A0F1D]/98 p-1 shadow-2xl backdrop-blur-xl">
                {champMatches.map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    onMouseDown={(ev) => {
                      ev.preventDefault();
                      setSelectedChamp(c.name);
                      setChampQuery(c.name);
                      setDropdownOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-[#E2E8F0] hover:bg-white/[0.09] hover:text-white cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <ChampAvatar name={c.name} ddKey={c.dd_key} size="xs" className="!h-5 !w-5" />
                      <span className="truncate font-medium">{c.name}</span>
                    </span>
                    <span className="font-mono text-[10px] text-[#94A3B8]">
                      {Math.round(c.patch_presence * 100)}%
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 3. Threat Priority Toggle */}
          <div className="inline-flex rounded-xl bg-black/45 border border-white/[0.08] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setThreat("must_ban")}
              className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                threat === "must_ban"
                  ? "bg-[#F43F5E]/85 text-white"
                  : "text-[#94A3B8] hover:text-white"
              }`}
            >
              {t(locale, "scrim_must_ban")}
            </button>
            <button
              type="button"
              onClick={() => setThreat("watch")}
              className={`rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                threat === "watch"
                  ? "bg-[#A78BFA]/35 text-white"
                  : "text-[#94A3B8] hover:text-white"
              }`}
            >
              {t(locale, "scrim_watch")}
            </button>
          </div>

          {/* 4. Optional Scrim Context Note */}
          <input
            id="scrim-intel-note"
            name="scrim-intel-note"
            aria-label={t(locale, "scrim_note_placeholder")}
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t(locale, "scrim_note_placeholder")}
            className="min-w-[240px] flex-1 rounded-xl border border-white/[0.1] bg-black/50 px-2.5 py-1.5 text-[12px] text-white placeholder:text-[#64748B] focus:border-[#A78BFA] focus:outline-none"
          />

          <button
            type="submit"
            disabled={!resolvedChamp}
            className="tactical-btn inline-flex items-center gap-1.5 rounded-xl bg-[#A78BFA] px-3 py-1.5 text-[12px] font-bold text-[#05070B] hover:bg-[#C4B5FD] disabled:opacity-40 cursor-pointer"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            <span>{t(locale, "scrim_save_btn")}</span>
          </button>
        </form>
      )}

      <PastePoolsModal
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        teamName={oppTeam.team_name}
        lineup={oppLineup}
        mode="opp_scrim"
        model={model}
        locale={locale}
        onApply={(items) => {
          const batch: NewScrimIntelInput[] = items.map((it) => ({
            teamId: oppTeam.team_id,
            teamName: oppTeam.team_name,
            playerName: it.playerName,
            role: it.role,
            champion: it.champion,
            threat: "watch",
            note: "Pasted scrim pool",
          }));
          if (onAddBatch) {
            onAddBatch(batch);
          } else {
            for (const entry of batch) onAdd(entry);
          }
          toast.success(
            `Added ${batch.length} pasted scrim read${batch.length === 1 ? "" : "s"} for ${oppTeam.team_name} — Live Draft synced`,
            { duration: 2400 }
          );
        }}
      />
    </div>
  );
}
