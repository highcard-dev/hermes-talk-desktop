"""Install reversible hooks into Hermes Talk 0.22.0. Run as the Hermes owner."""
from pathlib import Path
import os
import shutil
import sys

root = Path(os.environ.get("HERMES_HOME") or Path.home() / ".hermes")
plugin = root / "plugins/hermes-talk"
path = plugin / "dashboard/plugin_api.py"
module = plugin / "desktop_memory.py"
original = path.read_text()
backup = path.with_suffix(".before-desktop")
marker = "# Hermes Talk Desktop companion v1"
def replace(s, old, new):
    if s.count(old) != 1:
        raise SystemExit("Incompatible Hermes Talk layout, no changes made")
    return s.replace(old, new)

def patched(original):
    s = original.replace("    # Desktop clients may start a call without requesting /status first.\n    if bound is None:\n        talk_apiserver.warm()\n", "")
    s = replace(s, "text_output: bool = False, bound=None):",
                "text_output: bool = False, bound=None, desktop_working=True):")
    s = replace(s, "\n    tools = _session_tools(bound)\n", """
    if bound is None:
        talk_apiserver.warm()
    identity = None if bound is not None else talk_host.host().identity_sections()
    if identity and not desktop_working:
        identity.pop("WORKING", None)
    tools = _session_tools(bound)
""")
    s = replace(s, "            None if bound is not None else talk_host.host().identity_sections(),",
                "            identity,")
    s = replace(s, '            **({"bound": bound} if bound is not None else {}),',
                '            **({"bound": bound} if bound is not None else {"desktop_working": body.get("desktopWorking") is not False}),')
    s = replace(s, '        "runs": talk_runs.list_runs(limit=RUNS_LIMIT, include_history=True),',
                '''        "runs": [dict(row, approvalPending=not row.get("fromHistory") and
                      talk_approvals.has_pending(row["runId"]))
                 for row in talk_runs.list_runs(limit=RUNS_LIMIT, include_history=True)],''')
    s = replace(s, "\nROUTE_HANDLERS = (", """
# Hermes Talk Desktop companion v1
import talk_approvals
import desktop_memory

@router.post("/memory")
async def desktop_context(request: Request) -> dict:
    require_dashboard_auth(request)
    body = await _json_body(request)
    try:
        return await asyncio.to_thread(desktop_memory.cache.request, body)
    except Exception:
        return {"state": "degraded"}

ROUTE_HANDLERS = (
    desktop_context,""")
    compile(s, str(path), "exec")
    return s


if marker in original:
    if not backup.exists() or patched(backup.read_text()) != original:
        raise SystemExit("Talk changed. Review the backup before restoring.")
    if "--remove" in sys.argv:
        shutil.copy2(backup, path)
        module.unlink(missing_ok=True)
        backup.unlink()
        sys.exit()
    s = original
else:
    if "--remove" in sys.argv:
        raise SystemExit("No installed hook to restore")
    s = patched(original)
    if backup.exists() or module.exists():
        raise SystemExit("Preserve and move the previous companion backup and module first")
    shutil.copy2(path, backup)
source = Path(__file__).with_name("desktop_memory.py")
compile(source.read_text(), str(module), "exec")
shutil.copyfile(source, module)
path.write_text(s)
print("Installed desktop companion. Reconnect dashboard sessions to activate.")
