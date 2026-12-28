"use client";

import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { isStaleChunkError, triggerGuardedChunkReload } from "@/lib/chunk-recovery";

interface PanelErrorBoundaryProps {
  panelName: string;
  resetKey?: string;
  children: React.ReactNode;
}

interface PanelErrorBoundaryState {
  hasError: boolean;
  message: string;
  isChunkError: boolean;
}

export class PanelErrorBoundary extends React.Component<
  PanelErrorBoundaryProps,
  PanelErrorBoundaryState
> {
  constructor(props: PanelErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "", isChunkError: false };
  }

  static getDerivedStateFromError(error: Error): PanelErrorBoundaryState {
    const isChunk = isStaleChunkError(error);
    return {
      hasError: true,
      isChunkError: isChunk,
      message: isChunk
        ? "A newer version of d-Rift was deployed while this tab was open. Refresh once to load the latest workspace bundles."
        : error?.message || "Unexpected rendering error",
    };
  }

  componentDidCatch(error: Error) {
    if (isStaleChunkError(error)) {
      triggerGuardedChunkReload();
    }
  }

  componentDidUpdate(prevProps: PanelErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: "", isChunkError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="bento-card rounded-2xl border border-amber-400/35 bg-amber-500/[0.08] p-6 text-center space-y-3"
        >
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-1 text-[11.5px] font-semibold text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>
              {this.state.isChunkError
                ? `${this.props.panelName} — New Update Ready`
                : `${this.props.panelName} encountered a rendering issue`}
            </span>
          </div>
          <p className="mx-auto max-w-md text-[12.5px] text-[#94A3B8]">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => {
              if (this.state.isChunkError && typeof window !== "undefined") {
                window.location.reload();
              } else {
                this.setState({ hasError: false, message: "", isChunkError: false });
              }
            }}
            className="tactical-btn inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-white/20 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{this.state.isChunkError ? "Refresh Latest Build" : "Retry Panel"}</span>
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
