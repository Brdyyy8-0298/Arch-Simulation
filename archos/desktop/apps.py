"""Interactive XFCE4 application controllers backed by ArchOS VFS, kernel, and xfconf."""

from __future__ import annotations

import datetime
import io
import os
import time
from typing import TYPE_CHECKING, Any

from archos.desktop.wm import WindowState
from archos.filesystem.paths import basename, dirname, expand_tilde, normalize_path
from archos.filesystem.permissions import format_mode


def _resolve_user_path(raw: str, home: str, cwd: str | None = None) -> str:
    return normalize_path(expand_tilde(raw, home), cwd or home)

if TYPE_CHECKING:
    from archos.desktop.session import DesktopSession


IMAGE_EXTS = (".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp")
MEDIA_EXTS = (".mp3", ".ogg", ".flac", ".wav", ".mp4", ".mkv", ".webm", ".avi")


def build_thunar_data(session: DesktopSession, path: str | None = None) -> dict[str, Any]:
    user = session.kernel.users.current_user
    gids = session.kernel.users.get_user_gids(user.username)
    vfs = session.kernel.vfs
    target = _resolve_user_path(path or user.home, user.home)
    if not vfs.isdir(target):
        target = user.home
    show_hidden = bool(session.xfconf.get_property("thunar", "/last-show-hidden", False))
    view_mode = str(session.xfconf.get_property("thunar", "/last-view", "ThunarIconView"))

    entries: list[dict[str, Any]] = []
    try:
        names = [n for n in vfs.listdir(target, uid=user.uid, gids=gids) if show_hidden or not n.startswith(".")]
        for name in names:
            full = f"{target.rstrip('/')}/{name}" if target != "/" else f"/{name}"
            try:
                st = vfs.stat(full, uid=user.uid, gids=gids, follow_symlinks=False)
                entries.append(
                    {
                        "name": name,
                        "path": full,
                        "isDir": st.is_dir,
                        "isSymlink": st.is_symlink,
                        "size": st.size,
                        "mode": format_mode(st.node_type, st.mode),
                        "octal": oct(st.mode & 0o777)[2:].zfill(3),
                        "owner": session.kernel.users.uid_to_name(st.uid),
                    }
                )
            except Exception:
                continue
        entries.sort(key=lambda e: (not e["isDir"], e["name"].lower()))
        err = ""
    except Exception as exc:
        err = str(exc)

    return {
        "path": target,
        "history": [target],
        "historyIdx": 0,
        "entries": entries,
        "selected": None,
        "clipboard": None,  # {"mode": "copy"|"cut", "path": str}
        "showHidden": show_hidden,
        "viewMode": "details" if "Detail" in view_mode else "icons",
        "error": err,
    }


def refresh_thunar_data(session: DesktopSession, data: dict[str, Any]) -> None:
    user = session.kernel.users.current_user
    gids = session.kernel.users.get_user_gids(user.username)
    vfs = session.kernel.vfs
    target = str(data.get("path") or user.home)
    while target != "/" and not vfs.isdir(target):
        target = dirname(target)
    if not vfs.isdir(target):
        target = user.home
    data["path"] = target

    show_hidden = bool(session.xfconf.get_property("thunar", "/last-show-hidden", data.get("showHidden", False)))
    view_mode = str(session.xfconf.get_property("thunar", "/last-view", "ThunarIconView"))
    data["showHidden"] = show_hidden
    data["viewMode"] = "details" if "Detail" in view_mode else "icons"

    entries: list[dict[str, Any]] = []
    try:
        names = [n for n in vfs.listdir(target, uid=user.uid, gids=gids) if show_hidden or not n.startswith(".")]
        for name in names:
            full = f"{target.rstrip('/')}/{name}" if target != "/" else f"/{name}"
            try:
                st = vfs.stat(full, uid=user.uid, gids=gids, follow_symlinks=False)
                entries.append(
                    {
                        "name": name,
                        "path": full,
                        "isDir": st.is_dir,
                        "isSymlink": st.is_symlink,
                        "size": st.size,
                        "mode": format_mode(st.node_type, st.mode),
                        "octal": oct(st.mode & 0o777)[2:].zfill(3),
                        "owner": session.kernel.users.uid_to_name(st.uid),
                    }
                )
            except Exception:
                continue
        entries.sort(key=lambda e: (not e["isDir"], e["name"].lower()))
        data["error"] = ""
    except Exception as exc:
        data["error"] = str(exc)
    data["entries"] = entries
    sel = data.get("selected")
    if sel and not any(e["path"] == sel for e in entries):
        data["selected"] = None


def build_mousepad_data(session: DesktopSession, file_path: str | None = None) -> dict[str, Any]:
    user = session.kernel.users.current_user
    gids = session.kernel.users.get_user_gids(user.username)
    vfs = session.kernel.vfs
    content = ""
    resolved = ""
    err = ""
    if file_path:
        resolved = _resolve_user_path(file_path, user.home)
        if vfs.isfile(resolved):
            try:
                content = vfs.read_file(resolved, uid=user.uid, gids=gids)
            except Exception as exc:
                err = str(exc)
        elif not vfs.exists(resolved):
            err = ""
    return {
        "path": resolved,
        "content": content,
        "savedContent": content,
        "dirty": False,
        "docVersion": 1,
        "status": err or ("New Document" if not resolved else f"Loaded {resolved}"),
    }


def build_terminal_data(session: DesktopSession, cwd: str | None = None) -> dict[str, Any]:
    user = session.kernel.users.current_user
    hostname = session.kernel.config.get_hostname()
    start_cwd = _resolve_user_path(cwd or session.kernel.shell.state.cwd or user.home, user.home)
    if not session.kernel.vfs.isdir(start_cwd):
        start_cwd = user.home
    return {
        "cwd": start_cwd,
        "promptUser": user.username,
        "hostname": hostname,
        "lines": [
            f"ArchOS XFCE Terminal — {user.username}@{hostname}",
            "Connected to live ArchOS shell & virtual filesystem. Type 'help' or 'exit'.",
        ],
        "history": [],
    }


def build_ristretto_data(session: DesktopSession, target_path: str | None = None) -> dict[str, Any]:
    user = session.kernel.users.current_user
    gids = session.kernel.users.get_user_gids(user.username)
    vfs = session.kernel.vfs

    default_dir = "/usr/share/backgrounds/xfce"
    if target_path:
        norm = _resolve_user_path(target_path, user.home)
        if vfs.isfile(norm):
            folder = dirname(norm)
            selected = norm
        elif vfs.isdir(norm):
            folder = norm
            selected = ""
        else:
            folder = default_dir
            selected = ""
    else:
        folder = default_dir
        selected = f"{default_dir}/xfce-stripes.svg"

    images: list[dict[str, Any]] = []
    if vfs.isdir(folder):
        try:
            for name in sorted(vfs.listdir(folder, uid=user.uid, gids=gids)):
                if not name.startswith(".") and name.lower().endswith(IMAGE_EXTS):
                    full = f"{folder.rstrip('/')}/{name}" if folder != "/" else f"/{name}"
                    try:
                        raw = vfs.read_file(full, uid=user.uid, gids=gids)
                        images.append(
                            {
                                "name": name,
                                "path": full,
                                "isSvg": name.lower().endswith(".svg"),
                                "svg": raw if name.lower().endswith(".svg") else "",
                                "size": len(raw.encode("utf-8")),
                            }
                        )
                    except Exception:
                        pass
        except Exception:
            pass

    idx = 0
    if selected:
        for i, img in enumerate(images):
            if img["path"] == selected:
                idx = i
                break

    return {
        "folder": folder,
        "images": images,
        "index": idx,
        "zoom": 100,
    }


def build_parole_data(target_path: str | None = None) -> dict[str, Any]:
    playlist = [
        {"title": "ArchOS Startup Ambience", "artist": "ArchOS Audio", "duration": 184, "path": "/usr/share/sounds/arch-chime.ogg"},
        {"title": "Alpine Breeze (XFCE Suite)", "artist": "Xfce Community", "duration": 212, "path": "/usr/share/sounds/xfce-alpine.flac"},
        {"title": "Rolling Kernel Synth", "artist": "PacMan Beats", "duration": 165, "path": "/home/user/Music/rolling-kernel.mp3"},
    ]
    if target_path:
        playlist.insert(0, {"title": basename(target_path), "artist": "Local File", "duration": 140, "path": target_path})
    return {
        "playlist": playlist,
        "index": 0,
        "playing": False,
        "position": 18,
        "volume": 75,
        "muted": False,
    }


def build_orage_data(session: DesktopSession) -> dict[str, Any]:
    now = datetime.date.today()
    return {
        "year": now.year,
        "month": now.month,
        "selectedDate": now.isoformat(),
        "events": session.xfconf.get_orage_events(),
    }


def build_taskmanager_data(session: DesktopSession) -> dict[str, Any]:
    procs = session.kernel.processes.list_processes()
    cfg = session.kernel.config
    used_kb = session.kernel.processes.total_rss_kb() + 512000
    cpu_total = min(98.0, round(sum(p.cpu_pct for p in procs) + len(session.wm.windows) * 1.4, 1))
    return {
        "cpuPct": cpu_total,
        "memUsedMb": round(used_kb / 1024.0, 1),
        "memTotalMb": round(cfg.total_mem_kb / 1024.0, 1),
        "processes": [
            {
                "pid": p.pid,
                "user": p.user,
                "command": p.command,
                "cmdline": p.cmdline,
                "cpu": p.cpu_pct,
                "memMb": round(p.rss_kb / 1024.0, 1),
                "state": p.state,
            }
            for p in procs
        ],
    }


def handle_app_action(session: DesktopSession, win: WindowState, action: str, payload: dict[str, Any]) -> None:
    """Mutate application window state in response to user actions."""
    user = session.kernel.users.current_user
    gids = session.kernel.users.get_user_gids(user.username)
    vfs = session.kernel.vfs
    app_id = win.app_id

    if app_id == "thunar":
        data = win.data
        if action == "navigate":
            dest = _resolve_user_path(str(payload.get("path", user.home)), user.home, data.get("path", user.home))
            if vfs.isdir(dest):
                hist = list(data.get("history", []))
                idx = int(data.get("historyIdx", 0))
                hist = hist[: idx + 1]
                if not hist or hist[-1] != dest:
                    hist.append(dest)
                data["history"] = hist
                data["historyIdx"] = len(hist) - 1
                data["path"] = dest
                data["selected"] = None
                data["error"] = None
                win.title = f"{basename(dest) or '/'} - File Manager"
                refresh_thunar_data(session, data)
        elif action == "back":
            idx = int(data.get("historyIdx", 0))
            if idx > 0:
                idx -= 1
                data["historyIdx"] = idx
                data["path"] = data["history"][idx]
                data["error"] = None
                win.title = f"{basename(data['path']) or '/'} - File Manager"
                refresh_thunar_data(session, data)
        elif action == "forward":
            hist = list(data.get("history", []))
            idx = int(data.get("historyIdx", 0))
            if idx < len(hist) - 1:
                idx += 1
                data["historyIdx"] = idx
                data["path"] = hist[idx]
                data["error"] = None
                win.title = f"{basename(data['path']) or '/'} - File Manager"
                refresh_thunar_data(session, data)
        elif action == "up":
            cur = data.get("path", user.home)
            parent = dirname(cur)
            handle_app_action(session, win, "navigate", {"path": parent})
        elif action == "refresh":
            data["error"] = None
            refresh_thunar_data(session, data)
        elif action == "select":
            data["selected"] = payload.get("path")
        elif action == "toggleHidden":
            new_val = not bool(data.get("showHidden", False))
            data["showHidden"] = new_val
            session.xfconf.set_property("thunar", "/last-show-hidden", new_val)
            refresh_thunar_data(session, data)
        elif action == "setViewMode":
            mode = "details" if payload.get("mode") == "details" else "icons"
            data["viewMode"] = mode
            session.xfconf.set_property("thunar", "/last-view", "ThunarDetailsView" if mode == "details" else "ThunarIconView")
        elif action == "mkdir":
            name = str(payload.get("name", "")).strip()
            data["error"] = None
            if name and "/" not in name:
                target = normalize_path(name, data["path"])
                try:
                    vfs.mkdir(target, mode=0o755, uid=user.uid, gid=user.gid, gids=gids)
                    refresh_thunar_data(session, data)
                    session.refresh_desktop_icons()
                except Exception as exc:
                    data["error"] = str(exc)
        elif action == "touch":
            name = str(payload.get("name", "")).strip()
            data["error"] = None
            if name and "/" not in name:
                target = normalize_path(name, data["path"])
                try:
                    vfs.write_file(target, "", mode=0o644, uid=user.uid, gid=user.gid, gids=gids)
                    refresh_thunar_data(session, data)
                    session.refresh_desktop_icons()
                except Exception as exc:
                    data["error"] = str(exc)
        elif action == "rename":
            src = str(payload.get("path", ""))
            new_name = str(payload.get("newName", "")).strip()
            data["error"] = None
            if src and new_name and "/" not in new_name:
                dst = normalize_path(new_name, dirname(src))
                try:
                    if vfs.exists(dst, follow_symlinks=False):
                        raise FileExistsError(f"Target already exists: {new_name}")
                    vfs.move(src, dst, uid=user.uid, gids=gids)
                    if data.get("selected") == src:
                        data["selected"] = dst
                    refresh_thunar_data(session, data)
                    session.refresh_desktop_icons()
                except Exception as exc:
                    data["error"] = str(exc)
        elif action == "copy" or action == "cut":
            src = str(payload.get("path", "") or data.get("selected") or "")
            if src:
                data["clipboard"] = {"mode": action, "path": src}
        elif action == "paste":
            cb = data.get("clipboard")
            data["error"] = None
            if cb and cb.get("path"):
                src = cb["path"]
                base = basename(src)
                dst = normalize_path(base, data["path"])
                if cb["mode"] == "copy" and vfs.exists(dst, follow_symlinks=False):
                    dst = normalize_path(f"{base}.copy", data["path"])
                    n = 2
                    while vfs.exists(dst, follow_symlinks=False):
                        dst = normalize_path(f"{base}.copy{n}", data["path"])
                        n += 1
                try:
                    if cb["mode"] == "cut":
                        if vfs.exists(dst, follow_symlinks=False) and not vfs.isdir(dst):
                            raise FileExistsError(f"Target already exists: {basename(dst)}")
                        vfs.move(src, dst, uid=user.uid, gids=gids)
                        data["clipboard"] = None
                    else:
                        if vfs.isdir(src):
                            vfs.copy(src, dst, recursive=True, uid=user.uid, gid=user.gid, gids=gids)
                        else:
                            vfs.copy(src, dst, recursive=False, uid=user.uid, gid=user.gid, gids=gids)
                    refresh_thunar_data(session, data)
                    session.refresh_desktop_icons()
                except Exception as exc:
                    data["error"] = str(exc)
        elif action == "delete":
            src = str(payload.get("path", "") or data.get("selected") or "")
            permanent = bool(payload.get("permanent", False))
            data["error"] = None
            if src:
                try:
                    trash_dir = f"{user.home}/.local/share/Trash/files"
                    if not permanent and not src.startswith(trash_dir):
                        vfs.makedirs(trash_dir, mode=0o755, uid=user.uid, gid=user.gid, exist_ok=True, bypass_perm=True)
                        dst = f"{trash_dir}/{basename(src)}"
                        if vfs.exists(dst, follow_symlinks=False):
                            base_dst = dst
                            suffix = int(time.time())
                            while vfs.exists(f"{base_dst}.{suffix}", follow_symlinks=False):
                                suffix += 1
                            dst = f"{base_dst}.{suffix}"
                        vfs.move(src, dst, uid=user.uid, gids=gids)
                    else:
                        if vfs.exists(src, follow_symlinks=False):
                            vfs.rm_recursive(src, uid=user.uid, gids=gids)
                    data["selected"] = None
                    refresh_thunar_data(session, data)
                    session.refresh_desktop_icons()
                except Exception as exc:
                    data["error"] = str(exc)
        elif action == "chmod":
            src = str(payload.get("path", "") or data.get("selected") or "")
            octal = str(payload.get("mode", "")).strip()
            data["error"] = None
            if src and octal:
                try:
                    mode_val = int(octal, 8)
                    vfs.chmod(src, mode_val, uid=user.uid)
                    refresh_thunar_data(session, data)
                except Exception as exc:
                    data["error"] = str(exc)
        elif action == "openTerminalHere":
            session.launch_app("xfce4-terminal", args=[data.get("path", user.home)])
        elif action == "openEntry":
            target = str(payload.get("path", ""))
            if not target:
                return
            if vfs.isdir(target):
                handle_app_action(session, win, "navigate", {"path": target})
            elif target.lower().endswith(IMAGE_EXTS):
                session.launch_app("ristretto", args=[target])
            elif target.lower().endswith(MEDIA_EXTS):
                session.launch_app("parole", args=[target])
            else:
                session.launch_app("mousepad", args=[target])

    elif app_id == "mousepad":
        data = win.data
        if action == "updateContent":
            content = str(payload.get("content", ""))
            data["content"] = content
            data["dirty"] = content != data.get("savedContent", "")
        elif action == "newFile":
            data["path"] = ""
            data["content"] = ""
            data["savedContent"] = ""
            data["dirty"] = False
            data["docVersion"] = int(data.get("docVersion", 1)) + 1
            data["status"] = "New Document"
            win.title = "Untitled - Mousepad"
        elif action == "openFile":
            target = _resolve_user_path(str(payload.get("path", "")), user.home)
            if vfs.isfile(target):
                try:
                    txt = vfs.read_file(target, uid=user.uid, gids=gids)
                    data["path"] = target
                    data["content"] = txt
                    data["savedContent"] = txt
                    data["dirty"] = False
                    data["docVersion"] = int(data.get("docVersion", 1)) + 1
                    data["status"] = f"Opened {target}"
                    win.title = f"{basename(target)} - Mousepad"
                except Exception as exc:
                    data["status"] = f"Error: {exc}"
            else:
                data["status"] = f"Not found: {target}"
        elif action == "save" or action == "saveAs":
            if "content" in payload:
                data["content"] = str(payload.get("content", ""))
            target = str(payload.get("path") or data.get("path") or "").strip()
            if not target:
                data["status"] = "Specify a file path to save"
                return
            norm = _resolve_user_path(target, user.home)
            try:
                vfs.write_file(norm, str(data.get("content", "")), mode=0o644, uid=user.uid, gid=user.gid, gids=gids)
                data["path"] = norm
                data["savedContent"] = data.get("content", "")
                data["dirty"] = False
                data["docVersion"] = int(data.get("docVersion", 1)) + 1
                data["status"] = f"Saved {norm}"
                win.title = f"{basename(norm)} - Mousepad"
                session.refresh_desktop_icons()
            except Exception as exc:
                data["status"] = f"Save failed: {exc}"

    elif app_id == "xfce4-terminal":
        import re

        data = win.data
        cur_user = session.kernel.users.current_user
        hostname = session.kernel.config.get_hostname()
        cwd = data.get("cwd", user.home)

        def _fmt_prompt(cmd_text: str = "") -> str:
            short_cwd = "~" if cwd == cur_user.home else (
                "~/" + cwd[len(cur_user.home) + 1 :] if cwd.startswith(cur_user.home + "/") else cwd
            )
            return (
                f"[\x1b[1;92m{cur_user.username}\x1b[0m@\x1b[96m{hostname}\x1b[0m "
                f"\x1b[1;94m{short_cwd}\x1b[0m]$ {cmd_text}"
            )

        if action == "clear":
            data["lines"] = []
            return

        if action == "interrupt":
            cur_input = str(payload.get("input", ""))
            lines = list(data.get("lines", []))
            lines.append(_fmt_prompt(f"{cur_input}\x1b[91m^C\x1b[0m"))
            data["lines"] = lines[-600:]
            return

        if action == "runCommand":
            raw_cmd = str(payload.get("command", ""))
            cmd_line = raw_cmd.strip()
            hist = list(data.get("history", []))
            if cmd_line and (not hist or hist[-1] != cmd_line):
                hist.append(cmd_line)
            data["history"] = hist[-200:]

            lines = list(data.get("lines", []))
            lines.append(_fmt_prompt(raw_cmd))

            if not cmd_line:
                data["lines"] = lines[-600:]
                return
            if cmd_line == "clear":
                data["lines"] = []
                return
            if cmd_line == "exit":
                session.wm.close(win.id)
                return

            from archos.shell.executor import ExecContext

            # Run command against the real shell executor with ANSI colors enabled
            # while ensuring raw-termios fullscreen TUIs cleanly degrade instead of blocking PTY stdin.
            old_cwd = session.kernel.shell.state.cwd
            old_env_pwd = session.kernel.shell.state.env.get("PWD")
            old_guard = os.environ.get("ARCHOS_FORCE_NON_INTERACTIVE_TTY")
            session.kernel.shell.state.cwd = cwd
            session.kernel.shell.state.env["PWD"] = cwd
            os.environ["ARCHOS_FORCE_NON_INTERACTIVE_TTY"] = "1"
            out_buf = io.StringIO()
            err_buf = io.StringIO()
            ctx = ExecContext(
                kernel=session.kernel,
                state=session.kernel.shell.state,
                executor=session.kernel.shell.executor,
                stdin=io.StringIO(""),
                stdout=out_buf,
                stderr=err_buf,
                interactive=False,
                prompt_fn=lambda _p="": "y",
                is_tty=True,
            )
            try:
                session.kernel.shell.executor.execute_source(cmd_line, ctx)
            except Exception as exc:
                err_buf.write(f"\x1b[91m{exc}\x1b[0m\n")
            finally:
                if old_guard is None:
                    os.environ.pop("ARCHOS_FORCE_NON_INTERACTIVE_TTY", None)
                else:
                    os.environ["ARCHOS_FORCE_NON_INTERACTIVE_TTY"] = old_guard
                new_cwd = session.kernel.shell.state.cwd
                session.kernel.shell.state.cwd = old_cwd
                if old_env_pwd is None:
                    session.kernel.shell.state.env.pop("PWD", None)
                else:
                    session.kernel.shell.state.env["PWD"] = old_env_pwd

            data["cwd"] = new_cwd
            data["promptUser"] = session.kernel.users.current_user.username
            data["hostname"] = session.kernel.config.get_hostname()
            win.title = f"Terminal - {data['promptUser']}@{data['hostname']}"

            combined = out_buf.getvalue() + err_buf.getvalue()
            if "\x1b[2J" in combined:
                lines = []
                combined = combined.split("\x1b[2J")[-1]
            # Strip non-SGR CSI control sequences while keeping ANSI color codes (\x1b[...m)
            clean = re.sub(r"\x1b\[[0-9;?]*[A-LN-Za-ln-z]", "", combined)
            for raw_ln in clean.splitlines():
                if "\r" in raw_ln:
                    raw_ln = raw_ln.split("\r")[-1]
                lines.append(raw_ln)
            data["lines"] = lines[-600:]
            session.refresh_desktop_icons()

    elif app_id == "xfce4-settings":
        data = win.data
        if action == "setTab":
            data["tab"] = str(payload.get("tab", "overview"))
        elif action == "updateXfconf":
            channel = str(payload.get("channel", ""))
            prop = str(payload.get("prop", ""))
            value = payload.get("value")
            if channel and prop:
                session.xfconf.set_property(channel, prop, value)
                if channel == "xsettings" and prop == "/Net/ThemeName":
                    is_dark = "dark" in str(value).lower()
                    session.xfconf.set_property("xsettings", "/Xfce/DarkMode", is_dark)
                if channel == "xfwm4" and prop == "/general/workspace_count":
                    try:
                        session.wm.set_workspace_count(int(value))
                    except Exception:
                        pass
                if channel == "xfce4-desktop":
                    session.refresh_desktop_icons()
                win.data["snapshot"] = session.xfconf.get_snapshot()

    elif app_id == "xfce4-power-manager":
        if action == "updatePower":
            prop = str(payload.get("prop", ""))
            value = payload.get("value")
            if prop:
                session.xfconf.set_property("xfce4-power-manager", prop, value)
                win.data["power"] = session.xfconf.get_snapshot()["power"]

    elif app_id == "xfce4-taskmanager":
        if action == "refresh":
            win.data = build_taskmanager_data(session)
        elif action == "killProcess":
            pid = int(payload.get("pid", 0))
            if pid > 1:
                session.kernel.processes.terminate(pid)
                win.data = build_taskmanager_data(session)

    elif app_id == "ristretto":
        data = win.data
        imgs = data.get("images", [])
        if action == "next" and imgs:
            data["index"] = (int(data.get("index", 0)) + 1) % len(imgs)
        elif action == "prev" and imgs:
            data["index"] = (int(data.get("index", 0)) - 1) % len(imgs)
        elif action == "selectIndex" and imgs:
            idx = int(payload.get("index", 0))
            if 0 <= idx < len(imgs):
                data["index"] = idx
        elif action == "zoom":
            delta = int(payload.get("delta", 0))
            if delta == 0:
                data["zoom"] = 100
            else:
                data["zoom"] = max(25, min(300, int(data.get("zoom", 100)) + delta))
        elif action == "setAsWallpaper" and imgs:
            cur = imgs[int(data.get("index", 0))]
            session.xfconf.set_property("xfce4-desktop", "/backdrop/screen0/monitor0/workspace0/last-image", cur["path"])
            session.notify("Desktop Wallpaper Updated", f"Set wallpaper to {cur['name']}")

    elif app_id == "parole":
        data = win.data
        pl = data.get("playlist", [])
        if action == "togglePlay":
            data["playing"] = not bool(data.get("playing", False))
        elif action == "next" and pl:
            data["index"] = (int(data.get("index", 0)) + 1) % len(pl)
            data["position"] = 0
        elif action == "prev" and pl:
            data["index"] = (int(data.get("index", 0)) - 1) % len(pl)
            data["position"] = 0
        elif action == "seek":
            data["position"] = max(0, int(payload.get("position", 0)))
        elif action == "volume":
            data["volume"] = max(0, min(100, int(payload.get("volume", 75))))
            data["muted"] = data["volume"] == 0
        elif action == "toggleMute":
            data["muted"] = not bool(data.get("muted", False))

    elif app_id == "orage":
        data = win.data
        if action == "prevMonth":
            m = int(data["month"]) - 1
            y = int(data["year"])
            if m < 1:
                m = 12
                y -= 1
            data["month"] = m
            data["year"] = y
        elif action == "nextMonth":
            m = int(data["month"]) + 1
            y = int(data["year"])
            if m > 12:
                m = 1
                y += 1
            data["month"] = m
            data["year"] = y
        elif action == "selectDate":
            data["selectedDate"] = str(payload.get("date", data["selectedDate"]))
        elif action == "addEvent":
            title = str(payload.get("title", "")).strip()
            date_str = str(payload.get("date", data["selectedDate"]))
            time_str = str(payload.get("time", "10:00")).strip() or "10:00"
            if title:
                events = session.xfconf.get_orage_events()
                events.append({"date": date_str, "title": title, "time": time_str})
                session.xfconf.save_orage_events(events)
                data["events"] = events
        elif action == "deleteEvent":
            idx = int(payload.get("index", -1))
            events = session.xfconf.get_orage_events()
            if 0 <= idx < len(events):
                events.pop(idx)
                session.xfconf.save_orage_events(events)
                data["events"] = events

    elif app_id == "xfce4-screenshooter":
        if action == "capture":
            ts = time.strftime("%Y-%m-%d_%H-%M-%S")
            dest_dir = _resolve_user_path("~/Pictures", user.home)
            vfs.makedirs(dest_dir, mode=0o755, uid=user.uid, gid=user.gid, exist_ok=True, bypass_perm=True)
            fname = f"Screenshot_{ts}.svg"
            fpath = f"{dest_dir}/{fname}"
            svg = (
                f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450">'
                f'<rect width="800" height="450" fill="#1b4975"/>'
                f'<rect width="800" height="28" fill="#2d343e"/>'
                f'<text x="16" y="19" fill="#e2e8f0" font-size="13" font-family="sans-serif">ArchOS XFCE Screenshot · {ts}</text>'
                f'<text x="40" y="230" fill="#cbd5e1" font-size="18" font-family="sans-serif">Captured {len(session.wm.windows)} open windows on Workspace {session.wm.active_workspace + 1}</text>'
                f'</svg>\n'
            )
            vfs.write_file(fpath, svg, mode=0o644, uid=user.uid, gid=user.gid, gids=gids)
            win.data["lastSaved"] = fpath
            session.notify("Screenshot Saved", f"Saved to {fpath}")
