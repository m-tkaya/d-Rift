import fs from "node:fs";
import path from "node:path";
import { DraftEdgeApp } from "@/components/DraftEdgeApp";
import type {
  DossiersBundle,
  DraftModelBundle,
  ShowcaseSeries,
  ValidationReportBundle,
} from "@/lib/types";

export default function HomePage() {
  const dataDir = path.join(process.cwd(), "public", "data");
  const dossiers: DossiersBundle = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dossiers.json"), "utf-8")
  );
  const model: DraftModelBundle = JSON.parse(
    fs.readFileSync(path.join(dataDir, "draft_model.json"), "utf-8")
  );
  const showcaseRaw: { series: ShowcaseSeries[] } = JSON.parse(
    fs.readFileSync(path.join(dataDir, "showcase_series.json"), "utf-8")
  );
  const validationReport: ValidationReportBundle = JSON.parse(
    fs.readFileSync(path.join(dataDir, "validation_report.json"), "utf-8")
  );

  return (
    <DraftEdgeApp
      dossiers={dossiers}
      model={model}
      showcaseSeries={showcaseRaw.series}
      validationReport={validationReport}
    />
  );
}
