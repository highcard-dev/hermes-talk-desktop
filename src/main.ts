import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Call, request, type Config } from "./call";
const el = (id: string) => document.getElementById(id) as HTMLInputElement;
const notice = (message: string) => (el("notice").textContent = message);
const defaults: Config = {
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
  el("call").textContent = call ? "Hang up" : "Start call";
  el("call").disabled = !cfg || locked || installing;
  el("save").disabled = el("test").disabled = !!call || installing;
  el("update").textContent = update || "Check for updates";
  void invoke("display", {
    text,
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
  old?.stop();
  void invoke("arm", { enabled: false });
  error = reason;
  if (reason) notice(reason);
  arm(reason ? 4000 : 750);
}
async function start() {
  if (call || locked || !cfg || installing) return;
  error = "";
  const active: Call = (call = new Call(cfg, render, (msg) => {
    if (call === active) end(msg);
  }));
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
  cfg = initial.config;
  locked = initial.locked;
  const values = cfg ?? defaults;
  for (const name of new Set([...initial.devices, values.mic]))
    if (name) el("mic").append(new Option(name, name));
  for (const [k, v] of Object.entries(values)) {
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
  void check();
  setInterval(() => void check(), 86400000);
}
void boot().catch(() => notice("Initialization failed. Restart Hermes Talk."));
