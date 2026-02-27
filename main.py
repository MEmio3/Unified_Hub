"""
main.py — Unified Hub Python backend (Eel + WebSocket/WebRTC edition)
======================================================================

WHAT CHANGED vs the old PyAudio/UDP version
--------------------------------------------
• ALL PyAudio threads removed — browser-native WebRTC handles mic/speaker
  (echo cancellation, jitter buffer, VAD, Opus encoding — for free)
• All audio infrastructure (queue, numpy PCM math, Opus codec) removed
• network.py now runs a WebSocket server + aiortc SFU; we just call its API
• py_start_host / py_start_client return a ws_url so the browser can open
  its own WebSocket + RTCPeerConnection directly to the server
• Client-side Python no longer has a socket; it uses eel.js_ws_send() to
  forward control messages through the browser's existing WebSocket
• Screen-share still uses Python mss/cv2 (unchanged), but frames now travel
  over the reliable WebSocket channel instead of UDP
• py_ping_host probes TCP (WebSocket port) instead of UDP
• media.py kept for screen capture helpers only (no audio methods called)
"""

import eel
import threading
import time
import json
import os
import base64
import tkinter as tk
from tkinter import filedialog

from config import ConfigManager
from network import NetworkNode

# media is kept for screen capture / video-thumbnail helpers only.
# We no longer call media.start_audio() / stop_audio().
from media import MediaManager

try:
    from chat_logger import ChatLogger
except ImportError:
    ChatLogger = None

try:
    import pygetwindow as gw
except ImportError:
    gw = None

# ── Eel init ──────────────────────────────────────────────────────────────────
eel.init('web', allowed_extensions=['.js', '.html', '.css'])

# ── Global State ──────────────────────────────────────────────────────────────
config        = ConfigManager.load_config()
media         = MediaManager()   # screen-capture + video-thumbnail only
net           = None             # NetworkNode  (set when room is hosted/joined)
connected     = False
video_sending = False
watching_uid  = None

# Mic / deafen state — Python holds the canonical bool; browser syncs to it
_mic_muted  = False
_deafened   = False

# Hidden Tkinter root for native file dialogs
tk_root = tk.Tk()
tk_root.withdraw()
tk_root.attributes("-topmost", True)


# ═════════════════════════════════════════════════════════════════════════════
#  WebBridge — network.py → JavaScript callbacks
# ═════════════════════════════════════════════════════════════════════════════

class WebBridge:
    """
    Translates NetworkNode server-side callbacks into eel JS calls.
    All methods are called from the network asyncio thread, so they must
    be non-blocking (eel() calls are safe from any thread).
    """

    def after(self, ms: float, func, *args):
        threading.Timer(ms / 1000.0, lambda: func(*args)).start()

    def show_secondary_host_prompt(self):
        eel.js_show_secondary_prompt()()

    def rebuild_controls_as_host(self):
        eel.js_rebuild_controls_as_host()()

    def update_all_chat_dps(self):
        pass  # UI rebuilds DPs from user-list packets natively

    # ── chat ──────────────────────────────────────────────────────────────────

    def on_chat_received(self, sender_uid: str, sender_nick: str,
                         message: str, msg_id: str = ""):
        b64_img = ""

        if message.startswith("[IMAGE_PREVIEW]|"):
            path = message.split("|", 1)[1]
            try:
                with open(path, "rb") as fh:
                    b64_img = ("data:image/jpeg;base64,"
                               + base64.b64encode(fh.read()).decode())
            except OSError:
                pass

        elif message.startswith("[VIDEO_PREVIEW]|"):
            parts      = message.split("|")
            thumb_path = parts[2] if len(parts) > 2 else ""
            try:
                if thumb_path and os.path.exists(thumb_path):
                    with open(thumb_path, "rb") as fh:
                        b64_img = ("data:image/jpeg;base64,"
                                   + base64.b64encode(fh.read()).decode())
            except OSError:
                pass

        dp_b64 = ""
        if net and sender_uid in net.dp_cache:
            dp_b64 = net.dp_cache[sender_uid]
        elif sender_uid == config["uid"]:
            dp_b64 = config.get("dp_dataurl", "")

        eel.js_on_chat_received(
            sender_uid, sender_nick, message, dp_b64, b64_img, msg_id
        )()

    # ── user list ─────────────────────────────────────────────────────────────

    def update_user_list_ui(self, parsed_users: list):
        """
        Accepts the legacy [uid, nick, live, dp, bio, status] list format
        that NetworkNode._to_parsed_list() produces.
        """
        users = []
        for u in parsed_users:
            if len(u) < 4:
                continue
            uid = u[0]
            users.append({
                "uid":    uid,
                "nick":   u[1],
                "isLive": u[2] == "1",
                "dp":     u[3],
                "bio":    u[4] if len(u) > 4 else "Hey there!",
                "status": u[5] if len(u) > 5 else "online",
                "isHost": (net.connected_peers.get(uid, {}).get("is_host", False)
                           if net else False),
            })
        eel.js_update_user_list(users)()

    # ── misc ──────────────────────────────────────────────────────────────────

    def set_user_speaking(self, uid: str):
        # Speaking detection is now handled by the browser's AudioWorklet
        # analysing the remote WebRTC track.  This callback is a no-op but
        # kept so NetworkNode doesn't need changing.
        pass

    def on_message_deleted(self, msg_id: str):
        eel.js_delete_message(msg_id)()

    def on_status_updated(self, uid: str, status: str):
        eel.js_status_updated(uid, status)()

    def render_video_frame(self, jpeg_bytes: bytes):
        """Show a screen-share frame on the host's own UI."""
        b64 = base64.b64encode(jpeg_bytes).decode()
        eel.js_render_video(b64)()

    def on_room_accepted(self, code: str, name: str):
        # Only used in old client-side JOIN flow (UDP); kept for compat.
        eel.js_on_room_accepted(code, name)()


bridge = WebBridge()


# ═════════════════════════════════════════════════════════════════════════════
#  Internal helpers
# ═════════════════════════════════════════════════════════════════════════════

def _build_history() -> list:
    """
    Returns a serialisable history list from the chat logger.
    Called by host-side functions that need to hand history to the browser.
    """
    if not (net and net.chat_logger):
        return []

    history = []
    for msg in net.chat_logger.history:
        dp_b64  = net.dp_cache.get(msg["uid"], "")
        b64_img = ""
        m       = msg["msg"]

        if m.startswith("[IMAGE_PREVIEW]|"):
            path = m.split("|", 1)[1]
            try:
                with open(path, "rb") as fh:
                    b64_img = ("data:image/jpeg;base64,"
                               + base64.b64encode(fh.read()).decode())
            except OSError:
                pass

        elif m.startswith("[VIDEO_PREVIEW]|"):
            parts      = m.split("|")
            thumb_path = parts[2] if len(parts) > 2 else ""
            try:
                if thumb_path and os.path.exists(thumb_path):
                    with open(thumb_path, "rb") as fh:
                        b64_img = ("data:image/jpeg;base64,"
                                   + base64.b64encode(fh.read()).decode())
            except OSError:
                pass

        # Resolve reactions
        raw_react = msg.get("reactions", {})
        resolved_react = {}
        for em, uids in raw_react.items():
            resolved_react[em] = []
            for ruid in uids:
                peer = net.connected_peers.get(ruid, {}) if net else {}
                resolved_react[em].append({
                    "uid": ruid,
                    "nick": peer.get("nick", "?"),
                    "dp": net.dp_cache.get(ruid, "") if net else "",
                })

        history.append({
            "uid":    msg["uid"],
            "nick":   msg["nick"],
            "msg":    m,
            "dp":     dp_b64,
            "b64_img": b64_img,
            "msg_id": msg.get("msg_id", ""),
            "reactions": resolved_react,
        })
    return history


def _host_send_to_peer(target_uid: str, pkt: dict):
    """
    Schedule a WebSocket send to a single connected peer (host only).
    Safe to call from any thread.
    """
    if not (net and net._loop):
        return
    payload = json.dumps(pkt)

    async def _send():
        peer = net.connected_peers.get(target_uid)
        if peer and peer.get("ws"):
            try:
                await peer["ws"].send(payload)
            except Exception:
                pass

    net._schedule(_send())


def _host_broadcast(pkt: dict, exclude_uid: str | None = None):
    """
    Schedule a JSON broadcast to all connected peers (host only).
    Safe to call from any thread.
    """
    if not (net and net._loop):
        return
    payload = json.dumps(pkt)
    net._schedule(net._broadcast(payload, exclude_uid=exclude_uid))


# ═════════════════════════════════════════════════════════════════════════════
#  EEL ENDPOINTS — Python ↔ JavaScript bridge
# ═════════════════════════════════════════════════════════════════════════════

# ── tones ─────────────────────────────────────────────────────────────────────

@eel.expose
def py_play_tone(tone_type: str):
    """Plays a short system beep for UI feedback on Windows."""
    def _play():
        try:
            import winsound
            tones = {
                "join":     [(440, 100), (660, 150)],
                "leave":    [(660, 100), (440, 150)],
                "mute":     [(300, 100), (250, 100)],
                "unmute":   [(400, 100), (500, 100)],
                "deafen":   [(200, 150)],
                "undeafen": [(600, 150)],
            }
            for freq, dur in tones.get(tone_type, []):
                winsound.Beep(freq, dur)
        except Exception:
            pass
    threading.Thread(target=_play, daemon=True).start()


# ── config / profile ──────────────────────────────────────────────────────────

@eel.expose
def py_get_config():
    return config


@eel.expose
def py_save_config(new_config: dict):
    global config
    # Preserve dp_path if the caller didn't send it
    if "dp_path" in config and "dp_path" not in new_config:
        new_config["dp_path"] = config["dp_path"]
    config.update(new_config)
    ConfigManager.save_config(config)
    if net:
        net.nickname = config["nickname"]
        net.bio      = config.get("bio", "")
        net.send_profile_update()


@eel.expose
def py_change_avatar():
    path = filedialog.askopenfilename(
        filetypes=[("Image Files", "*.png;*.jpg;*.jpeg")]
    )
    if path:
        try:
            from PIL import Image
            import io
            img = Image.open(path).convert("RGB")
            img.thumbnail((150, 150), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=85)
            b64 = ("data:image/jpeg;base64,"
                   + base64.b64encode(buf.getvalue()).decode())
            config["dp_dataurl"] = b64
            config["dp_path"]    = path
            ConfigManager.save_config(config)
            if net:
                net.send_profile_update()
            return b64
        except Exception:
            pass
    return None


# ── room lifecycle ────────────────────────────────────────────────────────────

@eel.expose
def py_start_host(room_name, port, pwd,
                  previous_code=None, channel_uid=None, text_only=False):
    """
    Starts the WebSocket + SFU server and returns connection info.

    Returns
    -------
    {
        "code":    <room_code>,
        "history": [...],
        "ws_url":  "ws://localhost:<port>"   ← browser connects here
    }
    """
    global net, connected

    if net:
        net.shutdown()

    net = NetworkNode(bridge, config)

    if previous_code:
        net.room_code = previous_code

    log_id = channel_uid or previous_code or None   # resolved after start_host
    net.start_host(int(port), room_name, pwd)

    # Now room_code is finalised — set up the logger
    if ChatLogger:
        net.chat_logger = ChatLogger(log_id or net.room_code)

    connected = True

    return {
        "code":    net.room_code,
        "history": _build_history(),
        "ws_url":  f"ws://localhost:{port}",
    }


@eel.expose
def py_start_client(ip: str, port, pwd: str):
    """
    Registers the connection target in Python state and returns the WebSocket
    URL for the browser to connect to.

    The browser (app.js) owns the actual WebSocket + RTCPeerConnection.
    Python is only called for native OS operations (file dialogs, beeps, etc.)

    Returns
    -------
    {"ws_url": "ws://<ip>:<port>"}
    """
    global net, connected

    if net:
        net.shutdown()

    net = NetworkNode(bridge, config)
    net.start_client(ip, int(port), pwd)
    connected = True

    return {"ws_url": f"ws://{ip}:{port}"}


@eel.expose
def py_start_client_text_only(ip: str, port, pwd: str):
    """
    Join a room in text-only mode (no mic/camera).
    In the new WebRTC architecture, 'text-only' simply means the browser
    does not call getUserMedia — everything else is identical to a normal join.

    Returns
    -------
    {"ws_url": "ws://<ip>:<port>"}
    """
    return py_start_client(ip, port, pwd)


@eel.expose
def py_disconnect(shutdown: bool = True):
    """
    Leave the current room.
    - shutdown=True  → tear down the server entirely
    - shutdown=False → keep server running, notify peers, go to lobby
    """
    global connected, net, video_sending, watching_uid

    connected     = False
    video_sending = False
    watching_uid  = None

    if net:
        if not net.is_host or shutdown:
            net.shutdown()
            net = None
        else:
            # Host goes to lobby — broadcast a system chat notice
            _host_broadcast({
                "type": "chat",
                "uid":  "SYSTEM",
                "nick": "System",
                "msg":  "Host has minimized to Lobby. Server is still running.",
                "msg_id": "",
            })


@eel.expose
def py_reenter_vc():
    """
    Re-enter the hosted room from the lobby (full voice+text).
    Returns room info + history so the JS can rebuild the chat panel.
    """
    global connected
    if not net:
        return None
    connected = True
    net.update_user_list()
    return {
        "name":    net.room_name,
        "code":    net.room_code,
        "history": _build_history(),
        "ws_url":  f"ws://localhost:{net.host_port}",
    }


@eel.expose
def py_reenter_text_only():
    """
    Re-enter hosted room from lobby in text-only mode.
    In the new architecture this is identical to py_reenter_vc — the browser
    decides not to start getUserMedia, Python doesn't need to do anything.
    """
    return py_reenter_vc()


# ── secondary host / migration ────────────────────────────────────────────────

@eel.expose
def py_migrate_server():
    """Promote secondary host and shut down this server instance."""
    if not (net and getattr(net, "sec_host_uid", None)):
        return False
    _host_broadcast({
        "type":         "migrate",
        "new_host_uid": net.sec_host_uid,
    })
    time.sleep(0.3)
    py_disconnect(shutdown=True)
    return True


@eel.expose
def py_request_secondary(uid: str):
    """
    Host asks a specific peer to become secondary host.
    Sends a direct WebSocket message to that peer's connection.
    """
    if not (net and net.is_host):
        return
    if uid not in net.connected_peers:
        return
    _host_send_to_peer(uid, {
        "type": "you_are_secondary_candidate",
        "host_uid": net.uid,
    })
    nick = net.connected_peers[uid].get("nick", "them")
    bridge.on_chat_received(
        "SYSTEM", "System", f"Requested {nick} to act as Secondary Host."
    )


@eel.expose
def py_accept_secondary():
    """
    Client accepts the secondary-host request.
    Python tells the browser to send the acceptance over its WebSocket.
    """
    eel.js_ws_send(json.dumps({
        "type": "secondary_accept",
        "uid":  config["uid"],
    }))()
    bridge.on_chat_received(
        "SYSTEM", "System", "✅ You accepted Secondary Host duties."
    )


# ── chat ──────────────────────────────────────────────────────────────────────

@eel.expose
def py_send_chat(text: str, msg_id: str = ""):
    """
    Host   → sends via the server-side NetworkNode (guarantees logging).
    Client → the browser already sent it over WebSocket; this is just a fallback.
    NOTE:  The browser renders the message optimistically — do NOT echo back.
    """
    if not net:
        return
    if not msg_id:
        msg_id = f"{config['uid'][:8]}_{int(time.time()*1000)}"
    if net.is_host:
        # net.send_text() handles logging + broadcast to all clients
        net.send_text(text, msg_id)
    # Do NOT call bridge.on_chat_received() — the browser already rendered it


@eel.expose
def py_edit_message(msg_id: str, new_msg: str):
    """Edit a chat message by ID — host logs + broadcasts, client forwards."""
    if not (net and msg_id and new_msg):
        return
    if net.is_host:
        if net.chat_logger:
            net.chat_logger.edit_message(msg_id, new_msg)
        _host_broadcast({
            "type":    "msg_edit",
            "uid":     config["uid"],
            "msg_id":  msg_id,
            "new_msg": new_msg,
        })
    else:
        eel.js_ws_send(json.dumps({
            "type":    "msg_edit",
            "uid":     config["uid"],
            "msg_id":  msg_id,
            "new_msg": new_msg,
        }))()


@eel.expose
def py_delete_message(msg_id: str):
    """Delete a chat message by ID — host logs + broadcasts, client forwards."""
    if not (net and msg_id):
        return
    if net.is_host:
        if net.chat_logger:
            net.chat_logger.delete_message(msg_id)
        _host_broadcast({
            "type":   "delete_msg",
            "uid":    config["uid"],
            "msg_id": msg_id,
        })
    else:
        eel.js_ws_send(json.dumps({
            "type":   "delete_msg",
            "uid":    config["uid"],
            "msg_id": msg_id,
        }))()
    # Remove locally immediately
    eel.js_delete_message(msg_id)()



@eel.expose
def py_react_message(msg_id: str, emoji: str, action: str = "add"):
    """Add/remove a reaction — host logs + broadcasts, client forwards."""
    if not (net and msg_id and emoji):
        return
    if net.is_host:
        if net.chat_logger:
            if action == "add":
                net.chat_logger.add_reaction(msg_id, config["uid"], emoji)
            else:
                net.chat_logger.remove_reaction(msg_id, config["uid"], emoji)
        # Build resolved reactions for broadcast
        reactions = {}
        if net.chat_logger:
            m = net.chat_logger.get_message(msg_id)
            if m:
                raw = m.get("reactions", {})
                for em, uids in raw.items():
                    reactions[em] = []
                    for ruid in uids:
                        peer = net.connected_peers.get(ruid, {})
                        reactions[em].append({
                            "uid": ruid,
                            "nick": peer.get("nick", "?"),
                            "dp": net.dp_cache.get(ruid, ""),
                        })
        _host_broadcast({
            "type": "msg_react",
            "msg_id": msg_id,
            "reactions": reactions,
        })
        # Also update locally
        eel.js_on_react(msg_id, reactions)()
    else:
        eel.js_ws_send(json.dumps({
            "type": "msg_react",
            "uid": config["uid"],
            "msg_id": msg_id,
            "emoji": emoji,
            "action": action,
        }))()


# ── status ────────────────────────────────────────────────────────────────────

@eel.expose
def py_set_my_status(status: str):
    """Broadcast a status change (online / idle / dnd / invisible)."""
    if not net:
        return
    if net.is_host:
        if net.uid in net.connected_peers:
            net.connected_peers[net.uid]["status"] = status
        _host_broadcast({
            "type":   "status_update",
            "uid":    net.uid,
            "status": status,
        })
        net.update_user_list()
    else:
        eel.js_ws_send(json.dumps({
            "type":   "status_update",
            "uid":    config["uid"],
            "status": status,
        }))()


# ── file attach ───────────────────────────────────────────────────────────────

@eel.expose
def py_attach_file():
    """
    Open a native file picker, build a local preview, then upload the file
    via the WebSocket server in a background thread.
    """
    if not net:
        return None

    path = filedialog.askopenfilename()
    if not path:
        return None

    size_mb = os.path.getsize(path) / (1024 * 1024)
    limit   = getattr(net, "file_size_limit_mb", 10)
    if size_mb > limit:
        bridge.on_chat_received(
            "SYSTEM", "System", f"File too large! Limit is {limit} MB."
        )
        return None

    filename  = os.path.basename(path)
    ext       = filename.lower().rsplit(".", 1)[-1]
    file_type = "file"
    b64_preview = ""

    if ext in ("png", "jpg", "jpeg", "gif", "bmp"):
        file_type = "image"
        try:
            with open(path, "rb") as fh:
                b64_preview = ("data:image/jpeg;base64,"
                               + base64.b64encode(fh.read()).decode())
        except OSError:
            pass

    elif ext in ("mp4", "mkv", "avi", "mov"):
        file_type = "video"
        try:
            thumb_img = media.extract_video_frame(path)
            if thumb_img:
                import io
                buf = io.BytesIO()
                thumb_img.save(buf, format="JPEG", quality=70)
                b64_preview = ("data:image/jpeg;base64,"
                               + base64.b64encode(buf.getvalue()).decode())
        except Exception:
            pass

    def upload_task():
        try:
            eel.js_upload_status(True, filename)()
            net.send_file(path)   # network.py handles base64 + WebSocket relay
            time.sleep(0.3)
        except Exception as exc:
            print(f"[Upload] Error: {exc}")
        finally:
            eel.js_upload_status(False, filename)()

    threading.Thread(target=upload_task, daemon=True).start()

    return {
        "filename": filename,
        "ext":      ext,
        "type":     file_type,
        "b64":      b64_preview,
        "path":     path,
    }


@eel.expose
def py_open_file(path: str):
    try:
        import platform
        if platform.system() == "Windows":
            os.startfile(path)
    except Exception:
        pass


# ── audio (browser-native WebRTC) ─────────────────────────────────────────────

@eel.expose
def py_toggle_mic():
    """
    Toggle mute state — bookkeeping only.
    The browser controls the actual WebRTC audio track directly.
    Returns the NEW muted state (True = muted).
    """
    global _mic_muted
    _mic_muted = not _mic_muted
    return _mic_muted


@eel.expose
def py_toggle_deafen():
    """
    Toggle deafen state — bookkeeping only.
    The browser mutes all remote <audio> elements directly.
    Returns the NEW deafened state (True = deafened).
    """
    global _deafened, _mic_muted
    _deafened = not _deafened
    if _deafened:
        _mic_muted = True
    return _deafened


@eel.expose
def py_get_audio_devices():
    """
    Audio device enumeration is now handled by the browser via
    navigator.mediaDevices.enumerateDevices().  Python returns an empty
    structure so the UI settings dropdowns remain visible but are populated
    by app.js instead.
    """
    return {"inputs": [], "outputs": [], "browser_managed": True}


@eel.expose
def py_set_audio_device(device_index, is_input: bool):
    """
    Hot-swap mic or speaker.  Since the browser owns the audio streams,
    Python forwards the request to app.js which re-calls getUserMedia with
    the new deviceId constraint.
    """
    eel.js_set_audio_device(int(device_index), is_input)()
    return True


@eel.expose
def py_set_user_volume(uid: str, volume):
    """
    Per-user volume.  Browser handles this via GainNode on the remote track.
    Python forwards the request to app.js.
    """
    try:
        vol = max(0.0, min(2.0, float(volume)))
        eel.js_set_user_volume(uid, vol)()
    except (ValueError, TypeError):
        pass


# ── screen share / video ──────────────────────────────────────────────────────

@eel.expose
def py_get_audio_sources_for_stream():
    """Alias kept for any JS that calls the old name."""
    return py_get_video_sources()


@eel.expose
def py_get_video_sources():
    """Return a list of capturable monitors and windows."""
    sources = []
    try:
        import mss
        with mss.mss() as sct:
            for i in range(1, len(sct.monitors)):
                sources.append({"id": f"monitor:{i}", "name": f"Screen {i}"})
    except Exception:
        sources.append({"id": "monitor:1", "name": "Primary Screen"})

    if gw:
        try:
            for w in gw.getAllWindows():
                if w.title and w.width > 10 and w.height > 10 and w.visible:
                    sources.append({
                        "id":   f"window:{w.title}",
                        "name": f"Window: {w.title[:45]}",
                    })
        except Exception:
            pass
    return sources


@eel.expose
def py_get_screen_previews():
    """Return monitor thumbnails (base64 JPEG) for the stream picker modal."""
    screens = []
    try:
        import mss as _mss
        with _mss.mss() as sct:
            for i in range(1, len(sct.monitors)):
                try:
                    raw = media.capture_monitor_thumb(monitor_idx=i, thumb_width=320)
                    b64 = (("data:image/jpeg;base64,"
                            + base64.b64encode(raw).decode()) if raw else "")
                    screens.append({
                        "id":    f"monitor:{i}",
                        "name":  f"Screen {i}",
                        "thumb": b64,
                    })
                except Exception:
                    pass
    except Exception:
        pass
    return screens


@eel.expose
def py_toggle_stream(res_type: str, fps_val, source_id: str = "monitor:1"):
    """
    Start / stop Python screen-capture and relay via WebSocket.

    Frames are captured by Python mss, JPEG-encoded, base64'd and broadcast
    as {"type":"stream_frame", "uid":..., "frame":"<b64>"} JSON messages.
    The SFU in network.py relays these to all connected peers so the HOST
    machine's bandwidth cost is one send per peer — but the encoding step
    happens once here.
    """
    global video_sending

    if video_sending:
        # ── stop ──────────────────────────────────────────────────────────
        video_sending = False
        if net:
            if net.uid in net.connected_peers:
                net.connected_peers[net.uid]["is_live"] = False
            _host_broadcast({"type": "stream_stop",  "uid": net.uid})
            net.update_user_list()
        return False

    # ── start ─────────────────────────────────────────────────────────────
    target_width = 1280
    if "1080" in res_type:
        target_width = 1920
    elif "480" in res_type:
        target_width = 854

    try:
        fps = int(str(fps_val).split()[0])
    except (ValueError, TypeError):
        fps = 30

    src_type, src_val = "monitor", "1"
    if ":" in source_id:
        src_type, src_val = source_id.split(":", 1)

    video_sending = True
    if net:
        if net.uid in net.connected_peers:
            net.connected_peers[net.uid]["is_live"] = True
        _host_broadcast({"type": "stream_start", "uid": net.uid})
        net.update_user_list()

    threading.Thread(
        target=_video_sender_thread,
        args=(target_width, fps, src_type, src_val),
        daemon=True,
    ).start()
    return True


@eel.expose
def py_watch_stream(uid: str):
    global watching_uid
    watching_uid = uid


@eel.expose
def py_stop_watching():
    global watching_uid
    watching_uid = None


# ── network utils ─────────────────────────────────────────────────────────────

@eel.expose
def py_ping_host(ip: str, port):
    """
    Probe whether a Unified Hub server is listening on ip:port.
    Uses a TCP connection attempt (WebSocket port) instead of the old UDP ping.
    Returns True if the port is open and accepting connections.
    """
    import socket as _socket
    try:
        s = _socket.socket(_socket.AF_INET, _socket.SOCK_STREAM)
        s.settimeout(2.0)
        s.connect((ip, int(port)))
        s.close()
        return True
    except Exception:
        try:
            s.close()
        except Exception:
            pass
        return False


# ── admin helpers ─────────────────────────────────────────────────────────────

@eel.expose
def py_ban_user(uid: str):
    if net and net.is_host:
        net.ban_user(uid)


@eel.expose
def py_unban_user(uid: str):
    if net and net.is_host:
        net.unban_user(uid)


# ═════════════════════════════════════════════════════════════════════════════
#  Screen-share sender thread
# ═════════════════════════════════════════════════════════════════════════════

def _video_sender_thread(target_width: int, fps: int,
                         source_type: str, source_val: str):
    """
    Captures the screen with Python mss, JPEG-encodes each frame, and
    broadcasts it to all peers via the WebSocket server as a JSON message.

    This runs entirely in Python — no browser API needed.
    The receiving browser's app.js sets img.src = "data:image/jpeg;base64,..."
    """
    global video_sending

    sleep_time = 1.0 / max(fps, 1)
    monitor_idx = 1

    if source_type == "monitor":
        try:
            monitor_idx = int(source_val)
        except ValueError:
            monitor_idx = 1

    while connected and video_sending:
        if not net:
            break

        start = time.time()
        region = None

        if source_type == "window" and gw:
            try:
                windows = gw.getWindowsWithTitle(source_val)
                if not windows:
                    video_sending = False
                    bridge.on_chat_received(
                        "SYSTEM", "System", "Stream ended: Window was closed."
                    )
                    if net:
                        if net.uid in net.connected_peers:
                            net.connected_peers[net.uid]["is_live"] = False
                        _host_broadcast({"type": "stream_stop", "uid": net.uid})
                        net.update_user_list()
                    break
                w = windows[0]
                if w.width > 0 and w.height > 0:
                    region = {
                        "top":    w.top,
                        "left":   w.left,
                        "width":  w.width,
                        "height": w.height,
                    }
            except Exception:
                pass

        if source_type == "window" and not region:
            time.sleep(sleep_time)
            continue

        jpeg_bytes = media.capture_screen_jpeg(
            max_width=target_width,
            region=region,
            monitor_idx=monitor_idx,
        )

        if jpeg_bytes:
            b64_frame = base64.b64encode(jpeg_bytes).decode()
            pkt = json.dumps({
                "type":  "stream_frame",
                "uid":   net.uid,
                "frame": b64_frame,
            })
            # Broadcast to all remote peers via the WebSocket server
            net._schedule(net._broadcast(pkt))
            # If the host themselves is watching, show it directly
            if watching_uid == net.uid:
                bridge.render_video_frame(jpeg_bytes)

        elapsed = time.time() - start
        if elapsed < sleep_time:
            time.sleep(sleep_time - elapsed)


# ═════════════════════════════════════════════════════════════════════════════
#  Entry point
# ═════════════════════════════════════════════════════════════════════════════

if __name__ == "__main__":
    try:
        eel.start('index.html', mode=None, host='localhost', port=8080, block=True)
    except Exception:
        print("[main] Falling back to default browser mode…")
        eel.start('index.html', mode='default', size=(1200, 800), port=8080)