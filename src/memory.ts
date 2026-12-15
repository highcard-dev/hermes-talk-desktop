import { invoke } from "@tauri-apps/api/core";
import type { Config } from "./call";

export type Snapshot = {
  state: string;
  age?: number;
  ms?: number;
  text?: string;
};
export async function memory(
  cfg: Config,
  action: "health" | "context" | "recall",
  query = "",
  changed = false,
): Promise<Snapshot> {
  if (!cfg.prefetch) return { state: "off" };
  try {
    const value = await invoke<Snapshot>("request", {
      route: "memory",
      body: {
        action,
        query,
        enabled: true,
        changed,
        interval: cfg.interval,
        budget: cfg.budget,
      },
    });
    return value?.state ? value : { state: "standard" };
  } catch (e) {
    return { state: String(e).includes("SSH") ? "offline" : "standard" };
  }
}
export function health(s: Snapshot) {
  const age =
    s.age == null
      ? ""
      : " · " +
        (s.age < 60 ? s.age + "s" : Math.floor(s.age / 60) + "m") +
        " old";
  const ms = s.ms
    ? " · " +
      (s.ms < 1000 ? s.ms + "ms" : (s.ms / 1000).toFixed(1) + "s") +
      " recall"
    : "";
  const labels: Record<string, string> = {
    standard: "Standard Talk",
    offline: "Connection unavailable",
    off: "Prefetch off",
    degraded: "Degraded",
    ready: "Ready",
    warming: "Warming",
    unconfigured: "No Hindsight",
  };
  return "Memory · " + (labels[s.state] ?? "Unknown") + age + ms;
}
