# Optional Hindsight companion

This is a small, reversible integration for the Hermes Talk 0.22.0 dashboard plugin on a trusted single-user Hermes installation. Standard Talk works without it. It adds memory status, direct recall, background prefetch, per-call WORKING selection and pending approval indicators.

1. Configure Hindsight on the Hermes host first. The worker reads `$HERMES_HOME/hindsight/config.json` (default `~/.hermes/hindsight/config.json`) and uses its API URL, primary bank and up to seven additional recall banks. Use a loopback tunnel or HTTPS. Set `HINDSIGHT_API_KEY` in the Hermes environment. Never put a server key in desktop preferences.
2. Run `python3 server/install.py` from this checkout as the account that owns Hermes. The installer targets `$HERMES_HOME/plugins/hermes-talk`, saves `dashboard/plugin_api.before-desktop`, copies the helper and patches the authenticated dashboard routes. An unfamiliar source layout stops installation. No separate daemon or public port is needed.
3. Reconnect the dashboard or quit and reopen the desktop client. The Memory tab should change from Warming to Ready. Check that the host's Talk API address matches the gateway bind address if session history searches fail.
4. Put short, non-secret project and alias notes in `$HERMES_HOME/memories/WORKING.md`. Talk reads them on new calls. If you have configured TALK_IDENTITY_INCLUDE, make sure it includes WORKING alongside the other sections you want.

The worker starts with the first desktop memory request and expires when heartbeats stop. It queries configured banks in parallel, extracts short fact excerpts, and interleaves them across banks. This is an extractive summary. Generic recall can miss recent work. Text filtering is best effort. Only enable banks whose contents may be shared with the voice provider and people in earshot. A local dashboard process shares its cache across clients using that same process. Use a separate SSH account and isolated dashboard for each operator.

The worker reports partial failures, retains recent usable excerpts during an outage and drops old results. A live search waits up to 32 seconds. Background requests read the eight newest facts per bank through the Hindsight list API with a 20-second deadline. Full semantic recall runs only for targeted searches. Neither blocks pickup. The token slider is a character-based estimate. The helper does not persist results or audio. Dashboard and provider retention policies still apply.

Run `python3 server/install.py --remove` before updating Hermes Talk to restore the saved source and remove the helper. Restart the dashboard. Reapply the installer after checking compatibility with the new plugin. Desktop updates do not update this server integration.
