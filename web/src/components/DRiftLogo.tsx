"use client";

import React from "react";

interface DRiftLogoProps {
  size?: number;
  className?: string;
}

/**
 * Split-Diamond Rift Monolith — bespoke geometric mark for d-Rift.
 * Pure white vertical diamond sliced diagonally by Summoner's Rift's negative-space fissure,
 * edged by surgical Royal Cobalt (Blue Side) and Broadcast Crimson (Red Side) micro-facets.
 */
export function DRiftLogo({ size = 30, className = "" }: DRiftLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      {/* Upper-left diamond shard (pure stark white) */}
      <polygon points="32,4 45.2,20.5 22.8,48.5 9.6,32" fill="#FFFFFF" />

      {/* Lower-right diamond shard (pure stark white) */}
      <polygon points="48.8,25 54.4,32 32,60 26.4,53" fill="#FFFFFF" />

      {/* Blue-Side surgical upper-left cobalt bevel */}
      <polygon points="32,4 28.4,11.6 15.6,27.8 9.6,32" fill="#2563EB" />

      {/* Red-Side surgical lower-right crimson bevel */}
      <polygon points="54.4,32 48.4,36.2 35.6,52.4 32,60" fill="#DC2626" />
    </svg>
  );
}
