import { health, memory, type Snapshot } from "./memory";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Call, request, type Config } from "./call";
const el = (id: string) => document.getElementById(id) as HTMLInputElement;
const notice = (message: string) => (el("notice").textContent = message);
const defaults: Config = {
  warm: true,
  ack: true,
  pulse: true,
  readytone: true,
  disconnect: true,
  volume: 65,
  hangup: true,
  announce: true,
  greeting: "silent",
  prompt: "",
  working: true,
  prefetch: true,
  interval: 5,
  budget: 1000,
  fallback: true,

  host: "",
  port: 0,
  identity: "",
  phrases: "Hello Druid\nOK Druid\nHello Lugh\nOK Lugh",
  sensitivity: 50,
  timeout: 30,
  autostart: true,
  sound: true,
  mic: "",
};
let cfg: Config | undefined,
  call: Call | undefined,
  paused = false,
  locked = false,
  armed = false,
  retry = 0,
  error = "",
  update = "",
  installing = false,
  frame = 0;
let memoryLabel = "Memory · idle",
  warming = false;
function report(s: Snapshot) {
  memoryLabel = health(s);
  render();
}
async function refresh() {
  if (
    !cfg ||
    call ||
    locked ||
    paused ||
    !cfg.warm ||
    warming ||
    installing ||
    Call.smoke
  )
    return;
  const active = cfg;
  warming = true;
  try {
    const status = await request<{ agentLoop?: string; configured: boolean }>(
      "status",
    );
    if (active !== cfg || call || locked || paused) return;
    const snap = await memory(active, "health");
    if (active !== cfg || call) return;
    report(snap);
    if (!status.configured || status.agentLoop === "none") {
      memoryLabel = "Agent unavailable · " + memoryLabel;
      render();
    }
  } catch {
    if (!call) report({ state: "offline" });
  } finally {
    warming = false;
  }
}
function render() {
  const text = locked
    ? "Locked"
    : installing
      ? "Installing…"
      : call
        ? call.muted
          ? "Muted"
          : call.ready
            ? "In conversation"
            : call.stage
        : paused
          ? "Paused"
          : error ||
            (!cfg ? "Setup required" : armed ? "Listening" : "Starting…");
  el("state").textContent = text;
  el("health").textContent = memoryLabel;
  el("call").textContent = call ? "Hang up" : "Start call";
  el("call").disabled = !cfg || locked || installing;
  el("save").disabled = el("test").disabled = !!call || installing;
  el("update").textContent = update || "Check for updates";
  void invoke("display", {
    text,
    memory: memoryLabel,
    calling: !!call,
    paused: call?.muted ?? paused,
    update,
    frame: call
      ? call.ready
        ? 1
        : 4 + (frame++ % 4)
      : locked || paused
        ? 2
        : error
          ? 3
          : 0,
  });
}
function arm(delay = 0) {
  clearTimeout(retry);
  armed = false;
  render();
  if (!cfg || call || locked || paused || installing) {
    void invoke("arm", { enabled: false });
    return;
  }
  retry = window.setTimeout(() => void invoke("arm", { enabled: true }), delay);
}
function end(reason = "") {
  const old = call;
  call = undefined;
  old?.stop(!!reason);
  void invoke("arm", { enabled: false });
  error = reason;
  if (reason) notice(reason);
  arm(reason ? 4000 : 750);
}
async function start() {
  if (call || locked || !cfg || installing) return;
  error = "";
  const active: Call = (call = new Call(
    cfg,
    render,
    (msg) => {
      if (call === active) end(msg);
    },
    report,
  ));
  active.acknowledge();
  arm();
  try {
    await invoke("arm", { enabled: false });
    if (call === active) await active.start();
  } catch (e) {
    if (call === active)
      end(
        typeof e === "string"
          ? e
          : e instanceof DOMException
            ? "Check microphone and speaker permissions"
            : e instanceof Error
              ? e.message
              : "Call failed",
      );
  }
}
async function check(manual = false) {
  if (installing) return;
  const install = manual && !!update;
  if (install && call) {
    notice("End the conversation before installing.");
    return;
  }
  if (install) {
    installing = true;
    arm();
  }
  try {
    const version = await invoke<string | null>("upgrade", { install });
    update = version ? "Install " + version : "";
    if (manual) notice(version ? "Update ready" : "Up to date");
  } catch {
    if (manual) {
      notice("Update unavailable. Try again later.");
      error = "Update check failed";
    }
  } finally {
    if (install) {
      installing = false;
      arm();
    }
    render();
  }
}
function action(id: string) {
  if (id === "call") {
    if (!cfg) void getCurrentWindow().show();
    else if (call) end();
    else void start();
  }
  if (id === "pause") {
    if (call) call.mute(!call.muted);
    else {
      paused = !paused;
      arm();
      void refresh();
    }
  }
  if (id === "update") void check(true);
}
const form = document.querySelector("form")!;
function mode() {
  const local = el("type").value === "local";
  el("hostLabel").hidden = el("identityLabel").hidden = local;
  el("sessionLabel").hidden = !local;
  el("host").required = !local;
  el("port").required = local;
}
el("type").onchange = () => {
  mode();
  el("port").value = el("type").value === "local" ? "9119" : "";
};
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-tab]",
)) {
  button.onclick = () => {
    document.querySelector(".selected")?.classList.remove("selected");
    button.classList.add("selected");
    for (const section of document.querySelectorAll("section"))
      section.hidden = section.id !== button.dataset.tab;
  };
}
function read() {
  const local = el("type").value === "local";
  const config: Config = { ...defaults };
  for (const k of Object.keys(defaults) as (keyof Config)[]) {
    const field = el(k);
    Object.assign(config, {
      [k]:
        typeof defaults[k] === "boolean"
          ? field.checked
          : typeof defaults[k] === "number"
            ? Number(field.value)
            : field.value.trim(),
    });
  }
  if (local) {
    config.host = "";
    config.identity = "";
  } else if (!config.host) throw Error("Enter an SSH host");
  const session = local ? el("session").value : "",
    talk = el("talk").value;
  return { config, secret: session || talk ? session + "\n" + talk : "" };
}
el("test").onclick = async () => {
  if (!form.reportValidity()) return;
  notice("Checking Hermes Talk…");
  try {
    const { config, secret } = read();
    const status = await request<{
      voiceMode: string;
      version: string;
      configured: boolean;
    }>("status", {}, config, secret);
    notice(
      !status.configured
        ? "Set up Hermes Talk credentials"
        : status.voiceMode !== "native"
          ? "Select native voice mode"
          : "Connected · Talk " + status.version,
    );
  } catch (e) {
    notice(String(e));
  }
};
form.onsubmit = async (event) => {
  event.preventDefault();
  if (call || installing) return;
  try {
    const { config, secret } = read();
    await invoke("save", { config, secret });
    cfg = config;
    memoryLabel = "Memory · idle";
    void refresh();
    el("session").value = el("talk").value = "";
    error = "";
    notice("Saved");
    arm();
    await getCurrentWindow().hide();
  } catch (e) {
    notice(String(e));
  }
};
el("call").onclick = () => action("call");
el("update").onclick = () => action("update");
async function boot() {
  await listen<string>("action", (e) => action(e.payload));
  await listen<boolean>("lock", (e) => {
    locked = e.payload;
    end();
    if (!locked) void refresh();
  });
  await listen("wake", () => {
    if (!paused && armed) void start();
  });
  await listen("armed", () => {
    if (!call && !locked && !paused) {
      armed = true;
      error = "";
      render();
    }
  });
  await listen<[number, number[]]>("samples", (e) => call?.feed(...e.payload));
  await listen<string>("mic-error", (e) => {
    if (call?.ready) {
      end(e.payload);
      return;
    }
    if (!call) {
      error = e.payload;
      notice(error);
      arm(10000);
    }
  });
  const initial = await invoke<{
    smoke?: boolean;
    config?: Config;
    devices: string[];
    locked: boolean;
  }>("init");
  Call.smoke = !!initial.smoke;
  cfg = initial.config ? { ...defaults, ...initial.config } : undefined;
  locked = initial.locked;
  const values = cfg ?? defaults;
  for (const name of new Set([...initial.devices, values.mic]))
    if (name) el("mic").append(new Option(name, name));
  for (const k of Object.keys(defaults) as (keyof Config)[]) {
    const v = values[k];
    if (typeof v === "boolean") el(k).checked = v;
    else el(k).value = String(v || (k === "port" ? "" : v));
  }
  el("type").value = cfg && !cfg.host ? "local" : "ssh";
  mode();
  if (cfg) notice("Settings saved locally");
  arm();
  setInterval(() => {
    if (call && !call.ready) render();
  }, 400);
  void refresh();
  setInterval(() => void refresh(), 60000);
  void check();
  setInterval(() => void check(), 86400000);
}
void boot().catch(() => notice("Initialization failed. Restart Hermes Talk."));
