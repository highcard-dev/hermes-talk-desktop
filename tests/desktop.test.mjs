import { chromium } from "playwright-core";
import { preview } from "vite";
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const live = process.env.HERMES_TEST_HOST;
test("tray and wake lifecycle with synthetic microphone", async (t) => {
  const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  t.after(() => server.httpServer.close());
  const browser = await chromium.launch({
    channel: "chrome",
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 460, height: 680 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let sessions = 0;
  if (live) {
    const script = readFileSync("src-tauri/src/bridge.py", "utf8").replaceAll(
      "'",
      "'\"'\"'",
    );
    const ssh = spawn("ssh", [
      "-T",
      "-oBatchMode=yes",
      "-oStrictHostKeyChecking=yes",
      "--",
      live,
      "python3 -u -c '" + script + "'",
    ]);
    t.after(() => ssh.stdin.end());
    const lines = createInterface({ input: ssh.stdout })[
      Symbol.asyncIterator
    ]();
    await page.exposeFunction("session", async () => {
      sessions++;
      ssh.stdin.write('{"route":"session","body":{}}\n');
      const msg = JSON.parse((await lines.next()).value);
      return msg.value;
    });
  } else {
    await page.exposeFunction("session", async () => {
      sessions++;
      return {
        clientSecret: "test",
        voiceMode: "native",
        offerUrl: "https://api.openai.com/v1/realtime/calls",
      };
    });
  }
  await page.addInitScript((live) => {
    window.callbacks = new Map();
    window.events = {};
    window.signal = (event, payload) =>
      window.callbacks.get(window.events[event])({ event, payload });
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      transformCallback(cb) {
        const id = window.callbacks.size;
        window.callbacks.set(id, cb);
        return id;
      },
      async invoke(cmd, args) {
        if (cmd === "plugin:event|listen") {
          window.events[args.event] = args.handler;
          return 1;
        }
        if (cmd === "init") return { devices: [], locked: false };
        if (cmd === "display") window.display = args;
        if (cmd === "upgrade") {
          if (args.install) window.installs = (window.installs || 0) + 1;
          return "99.0.0";
        }
        if (cmd === "arm") window.capture = args.enabled && !!args.calling;

        if (cmd === "arm" && args.enabled && !args.calling)
          window.signal("armed");
        if (cmd === "request") {
          if (!live && args.route === "memory")
            return { state: "ready", text: "cached context", age: 42, ms: 100 };
          if (!live && args.route === "runs")
            return { runs: window.testRuns ?? [] };
          if (args.route === "session") return window.session();
          if (args.route === "tool") {
            window.tools = (window.tools || 0) + 1;
            return {
              output:
                args.body.name === "delegate_task"
                  ? "WORK_STARTED #15 kind=agent (task)"
                  : "ok",
            };
          }
          return { configured: true, version: "0.22.0", voiceMode: "native" };
        }
      },
    };
    if (!live) {
      window.RTCPeerConnection = class {
        createDataChannel() {
          return (window.wire = {
            readyState: "open",
            close() {},
            sent: [],
            send(msg) {
              this.sent.push(JSON.parse(msg));
            },
          });
        }
        addTrack(t) {
          window.track = t;
        }
        createOffer() {
          return { sdp: "test" };
        }
        setLocalDescription() {}
        setRemoteDescription() {
          window.wire.onopen();
          window.emitVoice = (e) =>
            window.wire.onmessage({ data: JSON.stringify(e) });
          window.emitVoice({
            type: "session.created",
            session: {
              instructions: "original",
              tools: [{ name: "search_memory", type: "function" }],
            },
          });
          window.emitVoice({ type: "session.updated" });
        }
        close() {}
      };
      const nativeFetch = window.fetch;
      window.fetch = (url, options) =>
        url === "https://api.openai.com/v1/realtime/calls"
          ? Promise.resolve(new Response("test"))
          : nativeFetch(url, options);
    }
  }, !!live);
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.display?.text === "Setup required");
  await page.waitForFunction(
    () => document.querySelector("header img")?.naturalWidth > 0,
  );
  assert.equal(
    await page.locator("header img").evaluate((el) => new URL(el.src).pathname),
    "/icon.svg",
  );
  await page.fill("#host", "test-host");
  await page.click("#test");
  await page.waitForFunction(() =>
    document.querySelector("#notice").textContent.includes("Connected"),
  );
  if (process.env.SCREENSHOT)
    await page.screenshot({ path: process.env.SCREENSHOT });
  if (!live) {
    await page.click('[data-tab="voice"]');
    await page.fill("#prompt", "Custom guidance");
    await page.click('[data-tab="connection"]');
  }
  await page.click("#save");
  const state = (text) =>
    page.waitForFunction((t) => window.display?.text === t, text, {
      timeout: 65000,
    });
  await state("Listening");
  const action = (id) => page.evaluate((id) => window.signal("action", id), id);
  await action("pause");
  await state("Paused");
  await page.evaluate(() => window.signal("wake"));
  assert.equal(sessions, 0);
  await action("pause");
  await state("Listening");
  await page.evaluate(() => {
    window.signal("wake");
    window.signal("wake");
  });
  try {
    await state("In conversation");
  } catch (e) {
    console.error(await page.locator("#notice").textContent(), errors);
    throw e;
  }
  assert.equal(sessions, 1);
  assert.equal(await page.evaluate(() => window.capture), true);
  await action("update");
  assert.equal(await page.evaluate(() => window.installs ?? 0), 0);

  if (!live) {
    await page.evaluate(() => {
      const event = {
        type: "response.done",
        response: {
          status: "completed",
          output: [
            {
              type: "function_call",
              name: "test",
              arguments: "{}",
              call_id: "1",
            },
          ],
        },
      };
      window.wire.onmessage({ data: JSON.stringify(event) });
      window.wire.onmessage({ data: JSON.stringify(event) });
    });
    assert.equal(await page.evaluate(() => window.tools), 1);
    const sent = await page.evaluate(() => window.wire.sent);
    assert.ok(sent[0].session.instructions.includes("original"));
    assert.ok(sent[0].session.instructions.includes("Custom guidance"));
    assert.deepEqual(
      sent[0].session.tools.map((x) => x.name),
      ["search_memory", "end_call", "recall_memory"],
    );
    assert.ok(JSON.stringify(sent[1]).includes("cached context"));
    await page.evaluate(() => {
      window.testRuns = [
        { runId: 15, status: "running", approvalPending: true },
        { runId: 99, status: "done", output: "unrelated" },
      ];
      window.emitVoice({
        type: "response.done",
        response: {
          status: "completed",
          output: [
            {
              type: "function_call",
              name: "delegate_task",
              arguments: "{}",
              call_id: "2",
            },
          ],
        },
      });
    });
    const quiet = () =>
      page.evaluate(() =>
        window.emitVoice({
          type: "response.done",
          response: { status: "completed", output: [] },
        }),
      );
    await quiet();
    await page.waitForFunction(
      () => JSON.stringify(window.wire.sent).includes("needs approval"),
      null,
      { timeout: 8000 },
    );
    await page.evaluate(() => {
      window.testRuns[0] = {
        runId: 15,
        status: "done",
        output: "job_complete",
      };
      window.emitVoice({ type: "input_audio_buffer.speech_started" });
    });
    await quiet();
    await page.waitForTimeout(1700);
    assert.equal(
      await page.evaluate(() =>
        JSON.stringify(window.wire.sent).includes("job_complete"),
      ),
      false,
    );
    await page.evaluate(() =>
      window.emitVoice({ type: "input_audio_buffer.speech_stopped" }),
    );
    await page.waitForFunction(
      () => JSON.stringify(window.wire.sent).includes("job_complete"),
      null,
      { timeout: 8000 },
    );
    assert.equal(
      await page.evaluate(() =>
        JSON.stringify(window.wire.sent).includes("unrelated"),
      ),
      false,
    );
  }
  await action("pause");
  await state("Muted");
  assert.equal(await page.evaluate(() => window.capture), false);

  await action("call");
  await state("Listening");
  if (!live)
    assert.equal(await page.evaluate(() => window.track.readyState), "ended");
  await page.evaluate(() => window.signal("lock", true));
  await state("Locked");
  await page.evaluate(() => window.signal("lock", false));
  await state("Listening");
  await action("update");
  await page.waitForFunction(() => window.installs === 1);
  await state("Listening");
  if (!live) {
    await action("call");
    await state("In conversation");
    await page.evaluate(() => {
      window.wire.onmessage({
        data: JSON.stringify({
          type: "conversation.item.input_audio_transcription.completed",
          transcript: "private-mark",
        }),
      });
      const now = Date.now();
      Date.now = () => now + 31000;
    });
    await state("Listening");
    assert.equal(
      await page.evaluate(() =>
        JSON.stringify([
          localStorage,
          sessionStorage,
          document.body.innerText,
        ]).includes("private-mark"),
      ),
      false,
    );
    assert.equal(sessions, 2);
    await action("call");
    await state("In conversation");
    await page.evaluate(() => {
      window.emitVoice({
        type: "response.done",
        response: {
          status: "completed",
          output: [
            {
              type: "function_call",
              name: "end_call",
              arguments: "{}",
              call_id: "3",
            },
          ],
        },
      });
      window.emitVoice({ type: "output_audio_buffer.started" });
      window.emitVoice({
        type: "response.done",
        response: { status: "completed", output: [] },
      });
    });
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => window.capture), true);
    await page.evaluate(() =>
      window.emitVoice({ type: "output_audio_buffer.stopped" }),
    );
    await state("Listening");
    assert.equal(await page.evaluate(() => window.capture), false);
    assert.equal(await page.evaluate(() => window.tools), 2);
  }
  assert.deepEqual(errors, []);
});
