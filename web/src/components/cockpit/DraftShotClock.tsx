"use client";

import React, { useEffect, useRef, useState } from "react";
import { Clock, Pause, Play, RotateCcw } from "lucide-react";
import { toast } from "sonner";

export interface ShotClockState {
  on: boolean;
  duration: 30 | 60;
  secondsLeft: number;
}

/** `stateRef` lives in the cockpit, so the clock keeps its time when Stage Focus swaps the header. */
export function DraftShotClock({
  resetKey,
  resetNonce,
  isDraftComplete,
  stateRef,
}: {
  resetKey: string;
  resetNonce: number;
  isDraftComplete: boolean;
  stateRef: React.RefObject<ShotClockState>;
}) {
  const [timerOn, setTimerOn] = useState(stateRef.current.on);
  const [clockDuration, setClockDuration] = useState<30 | 60>(stateRef.current.duration);
  const [secondsLeft, setSecondsLeft] = useState(stateRef.current.secondsLeft);
  const durationRef = useRef<30 | 60>(clockDuration);
  durationRef.current = clockDuration;
  const seenKey = useRef(resetKey);
  const seenNonce = useRef(resetNonce);

  useEffect(() => {
    stateRef.current = { on: timerOn, duration: clockDuration, secondsLeft };
  }, [stateRef, timerOn, clockDuration, secondsLeft]);

  useEffect(() => {
    if (seenKey.current === resetKey) return;
    seenKey.current = resetKey;
    setSecondsLeft(durationRef.current);
  }, [resetKey]);

  useEffect(() => {
    if (seenNonce.current === resetNonce) return;
    seenNonce.current = resetNonce;
    setTimerOn(false);
    setSecondsLeft(durationRef.current);
  }, [resetNonce]);

  useEffect(() => {
    if (!timerOn || isDraftComplete) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerOn, isDraftComplete]);

  useEffect(() => {
    if (timerOn && secondsLeft <= 0) {
      setTimerOn(false);
    }
  }, [timerOn, secondsLeft]);

  const handleToggleTimer = () => {
    if (secondsLeft <= 0) {
      setSecondsLeft(clockDuration);
      setTimerOn(true);
      toast.info(`${clockDuration}s ${clockDuration === 30 ? "stage" : "scrim"} shot clock restarted`, {
        id: "draft-clock",
        duration: 1400,
      });
      return;
    }
    const next = !timerOn;
    setTimerOn(next);
    toast.info(
      next
        ? `${clockDuration}s ${clockDuration === 30 ? "stage" : "scrim"} shot clock running`
        : "Shot clock paused (time preserved)",
      { id: "draft-clock", duration: 1400 }
    );
  };

  const handleResetTimer = () => {
    setSecondsLeft(clockDuration);
    toast.info(`Shot clock reset to ${clockDuration}s`, {
      id: "draft-clock",
      duration: 1300,
    });
  };

  const handleToggleDuration = () => {
    const next: 30 | 60 = clockDuration === 30 ? 60 : 30;
    setClockDuration(next);
    setSecondsLeft(next);
    toast.info(
      next === 30 ? "Shot clock: 30s Stage mode" : "Shot clock: 60s Scrim mode",
      { id: "draft-clock", duration: 1500 }
    );
  };

  return (
    <div
      role="group"
      aria-label="Pauseable Stage Shot Clock"
      className="inline-flex items-center rounded-lg border border-[#E2E5EC] bg-[#F8F9FB] p-0.5 gap-0.5"
    >
      <button
        type="button"
        onClick={handleToggleTimer}
        aria-label={
          secondsLeft === 0
            ? "Shot clock time up — click to restart"
            : timerOn
              ? `Pause shot clock (${secondsLeft}s remaining)`
              : secondsLeft < clockDuration
                ? `Resume shot clock (${secondsLeft}s remaining)`
                : `Start ${clockDuration}s shot clock`
        }
        title={
          secondsLeft === 0
            ? "Time up — click to restart shot clock"
            : timerOn
              ? `Pause shot clock (preserves ${secondsLeft}s)`
              : secondsLeft < clockDuration
                ? `Resume shot clock from ${secondsLeft}s`
                : `Start ${clockDuration}s ${clockDuration === 30 ? "Stage" : "Scrim"} shot clock`
        }
        className={`tactical-btn inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[12px] tabular-nums cursor-pointer ${
          secondsLeft === 0
            ? "border-[#DC2626] bg-[#DC2626] text-white font-bold"
            : timerOn && secondsLeft <= 5
              ? "border-[#DC2626] bg-[#FEF2F2] text-[#DC2626] font-bold animate-pulse"
              : timerOn && secondsLeft <= 10
                ? "border-[#D97706] bg-[#FFFBEB] text-[#B45309] font-bold"
                : timerOn
                  ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8] font-bold"
                  : secondsLeft < clockDuration
                    ? "border-[#D97706]/50 bg-[#FFFBEB] text-[#92400E] font-bold"
                    : "border-transparent bg-transparent text-[#475569] hover:text-[#0F172A]"
        }`}
      >
        {secondsLeft === 0 ? (
          <>
            <Clock className="h-3 w-3 shrink-0" />
            <span>TIME UP</span>
          </>
        ) : timerOn ? (
          <>
            <Pause className="h-3 w-3 shrink-0" />
            <span>{secondsLeft}s</span>
          </>
        ) : (
          <>
            <Play className="h-3 w-3 shrink-0" />
            <span>{secondsLeft}s</span>
          </>
        )}
      </button>

      <button
        type="button"
        onClick={handleResetTimer}
        disabled={secondsLeft === clockDuration && !timerOn}
        aria-label={`Reset shot clock to ${clockDuration}s`}
        title={`Reset shot clock to ${clockDuration}s`}
        className="tactical-btn inline-flex items-center justify-center rounded-md p-1.5 sm:p-1 text-[#64748B] hover:bg-white hover:text-[#0F172A] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
      >
        <RotateCcw className="h-3 w-3" />
      </button>

      <button
        type="button"
        onClick={handleToggleDuration}
        aria-label={`Shot clock mode: ${clockDuration === 30 ? "30s Stage" : "60s Scrim"} — click to toggle`}
        title="Switch between 30s Stage and 60s Scrim shot clock"
        className={`tactical-btn rounded-md px-1.5 py-0.5 font-mono text-[12px] font-bold uppercase tracking-tight cursor-pointer ${
          clockDuration === 60
            ? "bg-[#0E1014] text-white"
            : "bg-white border border-[#E2E5EC] text-[#475569] hover:text-[#0F172A]"
        }`}
      >
        {clockDuration === 30 ? "30s Stage" : "60s Scrim"}
      </button>
    </div>
  );
}
