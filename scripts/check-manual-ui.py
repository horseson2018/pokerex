"""Optional AX smoke of the unsigned development lab on an explicitly named simulator."""
import json
import os
from pathlib import Path
import subprocess as sp
import time
from urllib.parse import quote


def validate(root: Path, lab: Path, udid: str):
    axe = os.environ.get("PF_AXE") or str(root / ".build/axe/axe")
    assert lab.parent == Path("/private/tmp") and lab.name.startswith("pfmanual.")

    def cmd(*args):
        return sp.check_output(list(map(str, args)), cwd=root, text=True, timeout=16)

    def admin(action, *args):
        env = dict(os.environ, PANEFERRY_STATE=str(lab / "state"))
        return json.loads(sp.check_output(["node", "host/admin.mjs", action, *args],
                          cwd=root / "companion", env=env, text=True))

    def tree():
        def walk(n):
            if isinstance(n, list):
                for child in n:
                    yield from walk(child)
            elif isinstance(n, dict):
                yield n
                yield from walk(n.get("children", []))
        return list(walk(json.loads(cmd(axe, "describe-ui", "--udid", udid))))

    def node(key, value, timeout=18):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            nodes = tree()
            hit = next((n for n in nodes if value in (n.get(key) or "")), None)
            if hit:
                return hit
            consent = next((n for n in nodes if n.get("AXLabel") in ("Allow", "允许", "Open", "打开")), None)
            if consent:
                cmd(axe, "tap", "--label", consent["AXLabel"], "--udid", udid)
            time.sleep(.2)
        raise AssertionError("missing visible " + value)

    def tapid(name):
        node("AXUniqueId", name)
        cmd(axe, "tap", "--id", name, "--udid", udid)

    def taprow(name):
        hit = node("AXLabel", name)
        cmd(axe, "tap", "--label", hit["AXLabel"], "--udid", udid)

    invite = admin("invite")["invite"]
    url = "paneferryrn://pair?invite=" + quote(json.dumps(invite), safe="")
    cmd("xcrun", "simctl", "openurl", udid, url)
    field = node("AXUniqueId", "pair.invite")
    # The system may resume an older pairing form before delivering the new URL.
    # Paste this lab's fresh invitation using the real iOS editing path.
    sp.run(["xcrun", "simctl", "pbcopy", udid], input=json.dumps(invite, separators=(",", ":")),
           text=True, check=True)
    cmd(axe, "tap", "--id", "pair.invite", "--udid", udid)
    cmd(axe, "key-combo", "--modifiers", "227", "--key", "4", "--udid", udid)
    cmd(axe, "key-combo", "--modifiers", "227", "--key", "25", "--udid", udid)
    field = node("AXUniqueId", "pair.invite")
    assert invite["token"] in (field.get("AXValue") or ""), "simulator paste did not select this lab"
    tapid("pair.submit")
    code = node("AXUniqueId", "pair.code")["AXLabel"]
    pending = next(v for v in admin("status")["pending"] if v["code"] == code)
    admin("allow", pending["handle"])
    taprow("PF ordinary Claude")
    node("AXLabel", "PF-ordinary-claude")
    node("AXLabel", "只读历史")
    assert not any(n.get("AXUniqueId") == "chat.send" for n in tree())
    chat_button = node("AXLabel", "切换到终端")
    tapid("tab.终端")
    terminal_button = node("AXLabel", "切换到聊天")
    assert chat_button["frame"] == terminal_button["frame"]
    node("AXLabel", "终端画面")
    tapid("tab.会话")
    node("AXLabel", "PF-ordinary-claude")
    node("AXUniqueId", "nav.panes")
    tapid("nav.back")
    taprow("PF ordinary Codex")
    node("AXLabel", "PF-ordinary-codex")
    tapid("tab.终端")
    node("AXLabel", "终端画面")
    tapid("tab.会话")
    node("AXLabel", "PF-ordinary-codex")
    tapid("nav.panes")
    node("AXLabel", "只读会话")
    tapid("nav.back")
    node("AXLabel", "PF-ordinary-codex")
    tapid("nav.back")
    taprow("PF ordinary agy")
    tapid("tab.会话")
    node("AXLabel", "尚未关联对话")
    assert not any(n.get("AXUniqueId") == "chat.send" for n in tree())
    tapid("tab.终端")
    node("AXLabel", "终端画面")
    tapid("agent.associate")
    node("AXLabel", "关联 Antigravity 的历史")
    node("AXUniqueId", "agent.conversation")
    return {"environment": "Release iPhone 17 Pro simulator, iOS 26.5",
            "nativePairCodeMatched": True, "ordinaryClaudeHistoryVisible": True,
            "readOnlySendControlAbsent": True, "oneTapBothWays": True,
            "ordinaryCodexBothWays": True, "switchFrame": chat_button["frame"], "panesReachable": True, "agyEmptyChatAndBack": True, "agyAssociationOpened": True}
