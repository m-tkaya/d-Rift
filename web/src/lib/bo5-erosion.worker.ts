/// <reference lib="webworker" />

import {
  computeScrimPrescription,
  simulateBo5PoolErosion,
  type Bo5PoolErosionReport,
  type ScrimPrescriptionReport,
} from "./draft-engine";
import type { DraftModelBundle, PlayerProfile, Role, SeriesFormat, TeamDossier } from "./types";

export interface Bo5ErosionWorkerRequest {
  id: number;
  ourTeam: TeamDossier;
  oppTeam: TeamDossier;
  ourLineupOverride: Record<Role, PlayerProfile>;
  oppLineupOverride: Record<Role, PlayerProfile>;
  model: DraftModelBundle;
  simulations: number;
  format?: SeriesFormat;
}

export interface Bo5ErosionWorkerResponse {
  id: number;
  erosion: Bo5PoolErosionReport;
  prescription: ScrimPrescriptionReport;
}

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

workerScope.onmessage = (event: MessageEvent<Bo5ErosionWorkerRequest>) => {
  const { id, ourTeam, oppTeam, ourLineupOverride, oppLineupOverride, model, simulations, format = "bo5" } =
    event.data;
  const erosion = simulateBo5PoolErosion({
    ourTeam,
    oppTeam,
    ourLineupOverride,
    oppLineupOverride,
    model,
    simulations,
  });
  const prescription = computeScrimPrescription({
    ourTeam,
    oppTeam,
    ourLineupOverride,
    oppLineupOverride,
    model,
    simulations,
    format,
  });
  const payload: Bo5ErosionWorkerResponse = { id, erosion, prescription };
  workerScope.postMessage(payload);
};
