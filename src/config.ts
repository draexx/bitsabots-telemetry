import type { TargetNode } from "./types";

export const TELEMETRY_KEY = "telemetry_data";
export const MAX_LOG_ENTRIES = 20;
export const DEGRADED_LATENCY_MS = 1_500;
export const REQUEST_TIMEOUT_MS = 10_000;

export const TARGET_NODES: readonly TargetNode[] = [
  {
    id: "WEB-CORE",
    name: "Portal Principal (Astro)",
    url: "https://pedrocarranza.com",
  },
  {
    id: "QRE-NODE",
    name: "Quick Response Engine",
    url: "https://qr.pedrocarranza.com",
  },
  {
    id: "DSB-NODE",
    name: "DevSec Sandbox",
    url: "https://dsb.pedrocarranza.com",
  },
    {
    id: "DGS-NODE",
    name: "Debt Splitter",
    url: "https://dgs.pedrocarranza.com",
  },
];
