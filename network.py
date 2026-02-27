"""
network.py — Unified Hub WebSocket + aiortc-SFU networking layer
=================================================================

REPLACES the original UDP system entirely.

HOST mode
---------
  • Runs an asyncio WebSocket server on the user-chosen port (e.g. 5555).
  • All text-chat, user-list, profile, file and control messages travel over
    that WebSocket as JSON   → 100 % reliable, zero packet-drop.
  • Each connecting browser also opens ONE WebRTC PeerConnection to the
    built-in aiortc SFU.  The SFU receives the peer's microphone track ONCE
    and uses MediaRelay to fan it out to every other peer – the Host machine
    never needs to duplicate audio per-peer again.
  • Screen-share still uses Python mss → JPEG, but now over the reliable
    WebSocket channel.  A future v2 can migrate to getDisplayMedia+WebRTC.

CLIENT mode
-----------
  • Python side is intentionally minimal: it stores the connection info and
    returns it to the browser via eel.
  • The browser connects directly to the host WebSocket (ws://host_ip:port).
  • Audio, video and chat all go straight browser ↔ host server — no Python
    intermediary, no extra serialisation.
  • Python is only called for native OS operations: file dialogs, config I/O,
    profile pictures, beep tones.

Dependencies (add to run.bat)
------------------------------
  pip install websockets aiortc
"""

import asyncio
import json
import time
import threading
import os
import base64

# ── optional imports ─────────────────────────────────────────────────────────

try:
    import websockets
    from websockets.exceptions import ConnectionClosed
    _WS_OK = True
except ImportError:
    print("[Network] MISSING: pip install websockets")
    _WS_OK = False

try:
    from aiortc import RTCPeerConnection, RTCSessionDescription
    from aiortc.contrib.media import MediaRelay
    _AIORTC_OK = True
except ImportError:
    print("[Network] MISSING: pip install aiortc   (voice will not work without it)")
    _AIORTC_OK = False

from config import ConfigManager
from chat_logger import ChatLogger


# ═════════════════════════════════════════════════════════════════════════════
class NetworkNode:
    """
    Single class for both HOST and CLIENT roles.

    HOST  – starts an asyncio WebSocket+SFU server.
    CLIENT – stores connection info; the browser handles its own WebSocket.
    """

    # ── init ──────────────────────────────────────────────────────────────────

    def __init__(self, app_callback, config):
        self.app    = app_callback
        self.config = config
        self.uid      = config["uid"]
        self.nickname = config["nickname"]
        self.bio      = config.get("bio", "")

        self.is_host = False
        self.running = False

        self.room_code     = ""
        self.room_name     = ""
        self.room_password = ""
        self.host_port     = 5555
        self.host_ip       = "0.0.0.0"

        # uid → peer-info dict
        # {ws, nick, dp, bio, is_host, is_live, status, last_seen}
        self.connected_peers: dict  = {}
        self.dp_cache:        dict  = {}
        self.banned_uids:     set   = set()
        self.file_size_limit_mb: int = 10

        self.sec_host_uid = None
        self.chat_logger  = None

        # asyncio infrastructure (host only)
        self._loop:   asyncio.AbstractEventLoop | None = None
        self._server  = None           # websockets.Server

        # aiortc SFU
        self._relay: MediaRelay | None = MediaRelay() if _AIORTC_OK else None
        # uid → list of (kind:str, relay_track)  – what this peer is publishing
        self._published_tracks: dict = {}
        # uid → RTCPeerConnection
        self._peer_connections: dict = {}

    # ── profile helpers ───────────────────────────────────────────────────────

    def load_my_dp_b64(self) -> str:
        dp = self.config.get("dp_dataurl", "")
        if dp.startswith("data:image"):
            return dp.split(",", 1)[1]
        return dp

    # ════════════════════════════════════════════════════════════════════════
    #  PUBLIC API (called by main.py)
    # ════════════════════════════════════════════════════════════════════════

    def start_host(self, port: int, room_name: str, password: str):
        self.is_host       = True
        self.room_name     = room_name
        self.room_password = password
        self.host_port     = port
        self.room_code     = ConfigManager.generate_room_code()
        self.running       = True

        # Register the host itself as a peer (no WebSocket socket – it's local)
        dp = self.load_my_dp_b64()
        self.connected_peers[self.uid] = {
            "ws": None, "nick": self.nickname, "dp": dp,
            "bio": self.bio, "is_host": True, "is_live": False,
            "status": "online", "last_seen": time.time(),
        }
        self.dp_cache[self.uid] = dp

        # Launch asyncio event loop in a daemon thread
        self._loop = asyncio.new_event_loop()
        threading.Thread(target=self._run_loop, daemon=True, name="NetLoop").start()

    def start_client(self, host_ip: str, port: int, password: str):
        """
        CLIENT mode – Python stores connection params only.
        The browser (app.js) uses these to open its own WebSocket + WebRTC.
        """
        self.is_host       = False
        self.host_ip       = host_ip
        self.host_port     = port
        self.room_password = password
        self.running       = True

    def shutdown(self):
        self.running = False
        if self._loop and not self._loop.is_closed():
            asyncio.run_coroutine_threadsafe(self._do_shutdown(), self._loop)
            # Give tasks a moment to clean up, then stop the loop
            threading.Timer(0.5, self._loop.call_soon_threadsafe,
                            args=(self._loop.stop,)).start()

    # ── chat / user-list helpers called by main.py ───────────────────────────

    def send_text(self, text: str, msg_id: str = "") -> str:
        """Host sends a chat message.  Returns msg_id."""
        if not msg_id:
            msg_id = f"{self.uid[:8]}_{int(time.time()*1000)}"
        if self.chat_logger:
            self.chat_logger.add_message(self.uid, self.nickname, text, msg_id)
        pkt = json.dumps({
            "type": "chat", "uid": self.uid,
            "nick": self.nickname, "msg": text, "msg_id": msg_id,
        })
        self._schedule(self._broadcast(pkt))
        return msg_id

    def send_profile_update(self):
        self.nickname = self.config["nickname"]
        self.bio      = self.config.get("bio", "")
        dp            = self.load_my_dp_b64()
        if self.uid in self.connected_peers:
            self.connected_peers[self.uid].update(
                {"nick": self.nickname, "bio": self.bio, "dp": dp}
            )
        self.dp_cache[self.uid] = dp
        pkt = json.dumps({
            "type": "profile_update", "uid": self.uid,
            "nick": self.nickname, "dp": dp, "bio": self.bio,
        })
        self._schedule(self._broadcast(pkt))
        self._schedule(self._push_user_list())

    def update_user_list(self):
        if self.is_host:
            self._schedule(self._push_user_list())

    def ban_user(self, uid_to_ban: str):
        if not self.is_host or uid_to_ban not in self.connected_peers:
            return
        peer = self.connected_peers[uid_to_ban]
        nick = peer.get("nick", "?")
        self.banned_uids.add(uid_to_ban)
        self._schedule(self._kick(uid_to_ban, "You have been BANNED by the Admin."))
        self.app.on_chat_received("SYSTEM", "System", f"🛡️ Admin banned {nick}.")

    def unban_user(self, uid_to_unban: str):
        if uid_to_unban in self.banned_uids:
            self.banned_uids.discard(uid_to_unban)
            self.app.on_chat_received(
                "SYSTEM", "System", f"🛡️ Unbanned UID: {uid_to_unban[:8]}…"
            )

    def send_file(self, filepath: str):
        """
        Read file, base64-encode it, broadcast as a JSON WebSocket message.
        Works for files up to file_size_limit_mb (default 10 MB).
        """
        filename = os.path.basename(filepath)
        try:
            with open(filepath, "rb") as fh:
                raw = fh.read()
        except OSError:
            return

        size_mb = len(raw) / (1024 * 1024)
        if size_mb > self.file_size_limit_mb:
            return

        ext    = filename.lower().rsplit(".", 1)[-1]
        b64    = base64.b64encode(raw).decode()
        msg_id = f"{self.uid[:8]}_{int(time.time()*1000)}"

        if self.chat_logger:
            if ext in ("png", "jpg", "jpeg", "gif", "bmp"):
                self.chat_logger.add_message(
                    self.uid, self.nickname, f"[IMAGE_PREVIEW]|{filepath}", msg_id)
            elif ext in ("mp4", "mkv", "avi", "mov", "webm"):
                self.chat_logger.add_message(
                    self.uid, self.nickname, f"[VIDEO_PREVIEW]|{filepath}|", msg_id)
            else:
                self.chat_logger.add_message(
                    self.uid, self.nickname, f"📎 Shared a file: '{filename}'", msg_id)

        pkt = json.dumps({
            "type": "file", "uid": self.uid, "nick": self.nickname,
            "filename": filename, "ext": ext,
            "data": b64, "msg_id": msg_id,
        })
        self._schedule(self._broadcast(pkt))

    # ════════════════════════════════════════════════════════════════════════
    #  ASYNCIO INTERNALS
    # ════════════════════════════════════════════════════════════════════════

    def _run_loop(self):
        asyncio.set_event_loop(self._loop)
        self._loop.run_until_complete(self._start_server())
        self._loop.run_forever()

    async def _start_server(self):
        if not _WS_OK:
            print("[Network] Cannot start – websockets not installed.")
            return
        try:
            self._server = await websockets.serve(
                self._handle_connection,
                "0.0.0.0",
                self.host_port,
                max_size=15 * 1024 * 1024,   # 15 MB max frame
                ping_interval=20,
                ping_timeout=60,
                reuse_address=True,
            )
            print(f"[Network] WebSocket SFU server listening on 0.0.0.0:{self.host_port}")
        except OSError as e:
            print(f"[Network] Port {self.host_port} already in use: {e}")
            print("[Network] Retrying in 2 seconds...")
            await asyncio.sleep(2)
            try:
                self._server = await websockets.serve(
                    self._handle_connection,
                    "0.0.0.0",
                    self.host_port,
                    max_size=15 * 1024 * 1024,
                    ping_interval=20,
                    ping_timeout=60,
                    reuse_address=True,
                )
                print(f"[Network] WebSocket SFU server listening on 0.0.0.0:{self.host_port}")
            except OSError as e2:
                print(f"[Network] FATAL: Cannot bind port {self.host_port}: {e2}")

    async def _do_shutdown(self):
        """Gracefully close all connections then stop the server."""
        goodbye = json.dumps({"type": "host_shutdown"})
        for uid, peer in list(self.connected_peers.items()):
            ws = peer.get("ws")
            if ws:
                try:
                    await ws.send(goodbye)
                    await ws.close()
                except Exception:
                    pass
        for pc in list(self._peer_connections.values()):
            try:
                await pc.close()
            except Exception:
                pass
        if self._server:
            self._server.close()
            try:
                await asyncio.wait_for(self._server.wait_closed(), timeout=2.0)
            except asyncio.TimeoutError:
                pass

    def _schedule(self, coro):
        """Thread-safe: schedule a coroutine on the asyncio loop."""
        if self._loop and not self._loop.is_closed():
            asyncio.run_coroutine_threadsafe(coro, self._loop)

    # ── main WebSocket handler ────────────────────────────────────────────────

    async def _handle_connection(self, ws):
        uid = None
        try:
            async for raw in ws:
                try:
                    msg = json.loads(raw)
                except (json.JSONDecodeError, ValueError):
                    continue

                t = msg.get("type", "")

                if t == "join":
                    uid = await self._on_join(ws, msg)
                    if uid is None:
                        break

                elif uid is None:
                    # Ignore everything until a valid JOIN is received
                    continue

                elif t == "webrtc_offer":
                    await self._on_webrtc_offer(uid, ws, msg)

                elif t == "webrtc_ice":
                    await self._on_webrtc_ice(uid, msg)

                elif t == "webrtc_renegotiate_answer":
                    await self._on_webrtc_renego_answer(uid, msg)

                elif t == "chat":
                    await self._on_chat(uid, msg)

                elif t == "file":
                    await self._on_file(uid, msg)

                elif t == "delete_msg":
                    await self._on_delete_msg(uid, msg)

                elif t == "profile_update":
                    await self._on_profile_update(uid, msg)

                elif t == "status_update":
                    await self._on_status_update(uid, msg)

                elif t == "stream_start":
                    await self._on_stream_event(uid, True)

                elif t == "stream_stop":
                    await self._on_stream_event(uid, False)

                elif t == "stream_frame":
                    # Host is broadcasting a screen-share JPEG frame (base64)
                    await self._on_stream_frame(uid, msg)

                elif t == "set_secondary_host":
                    await self._on_set_secondary(uid, msg)

                elif t == "beat":
                    if uid in self.connected_peers:
                        self.connected_peers[uid]["last_seen"] = time.time()

                elif t == "msg_delivered":
                    await self._on_msg_delivered(uid, msg)

                elif t == "msg_seen":
                    await self._on_msg_seen(uid, msg)

                elif t == "msg_react":
                    await self._on_msg_react(uid, msg)

                elif t == "msg_edit":
                    await self._on_msg_edit(uid, msg)

                elif t == "ping":
                    await ws.send(json.dumps({"type": "pong"}))

        except ConnectionClosed:
            pass
        except Exception as exc:
            print(f"[Network] Connection error ({uid}): {exc}")
        finally:
            if uid:
                await self._on_disconnect(uid)

    # ════════════════════════════════════════════════════════════════════════
    #  MESSAGE HANDLERS
    # ════════════════════════════════════════════════════════════════════════

    async def _on_join(self, ws, msg: dict):
        """
        Validate and register a new peer.
        Returns uid on success, None on rejection.
        """
        uid      = msg.get("uid", "").strip()
        nick     = msg.get("nick", "Unknown").strip() or "Unknown"
        password = msg.get("password", "")
        dp       = msg.get("dp", "")
        bio      = msg.get("bio", "")

        if not uid:
            await ws.send(json.dumps({"type": "rejected", "reason": "Missing UID."}))
            return None

        if uid in self.banned_uids:
            await ws.send(json.dumps({
                "type": "rejected", "reason": "You are BANNED from this room."
            }))
            return None

        if self.room_password and password != self.room_password:
            await ws.send(json.dumps({"type": "rejected", "reason": "Invalid Password."}))
            return None

        is_new = uid not in self.connected_peers
        # Preserve is_host flag if the host's own browser is reconnecting
        was_host = (self.connected_peers.get(uid, {}).get("is_host", False)
                    or uid == self.uid)
        was_live = self.connected_peers.get(uid, {}).get("is_live", False)
        self.connected_peers[uid] = {
            "ws": ws, "nick": nick, "dp": dp, "bio": bio,
            "is_host": was_host, "is_live": was_live,
            "status": "online", "last_seen": time.time(),
        }
        self.dp_cache[uid] = dp

        # ── build chat history ───────────────────────────────────────────
        history = []
        if self.chat_logger:
            for m in self.chat_logger.history:
                # Resolve reactions UIDs to {emoji: [{uid,nick,dp}, ...]}
                raw_react = m.get("reactions", {})
                resolved_react = {}
                for em, uids in raw_react.items():
                    resolved_react[em] = []
                    for ruid in uids:
                        peer = self.connected_peers.get(ruid, {})
                        resolved_react[em].append({
                            "uid": ruid,
                            "nick": peer.get("nick", "?"),
                            "dp": self.dp_cache.get(ruid, ""),
                        })
                # Build b64_img for image/video history entries
                b64_img = ""
                raw_msg = m.get("msg", "")
                if raw_msg.startswith("[IMAGE_PREVIEW]|"):
                    fpath = raw_msg.split("|", 1)[1]
                    if os.path.isfile(fpath):
                        try:
                            with open(fpath, "rb") as fh:
                                b64_img = "data:image/jpeg;base64," + base64.b64encode(fh.read()).decode()
                        except Exception:
                            pass
                elif raw_msg.startswith("[VIDEO_PREVIEW]|"):
                    fpath = raw_msg.split("|")[1]
                    if os.path.isfile(fpath):
                        try:
                            with open(fpath, "rb") as fh:
                                b64_img = "data:video/mp4;base64," + base64.b64encode(fh.read()).decode()
                        except Exception:
                            pass
                history.append({
                    "uid":       m["uid"],
                    "nick":      m["nick"],
                    "msg":       m["msg"],
                    "msg_id":    m.get("msg_id", ""),
                    "reactions": resolved_react,
                    "b64_img":   b64_img,
                })

        # ── send ACCEPTED + room info + history ──────────────────────────
        await ws.send(json.dumps({
            "type": "accepted",
            "room_code":          self.room_code,
            "room_name":          self.room_name,
            "file_size_limit_mb": self.file_size_limit_mb,
            "sec_host_uid":       self.sec_host_uid or "",
            "history":            history,
        }))

        # ── send current user list to the new joiner ─────────────────────
        await ws.send(json.dumps({
            "type":  "user_list",
            "users": self._build_user_list(),
        }))

        # ── notify all other peers ───────────────────────────────────────
        if is_new:
            join_pkt = json.dumps({
                "type": "chat", "uid": "SYSTEM", "nick": "System",
                "msg": f"{nick} joined.", "msg_id": "",
            })
            await self._broadcast(join_pkt, exclude_uid=uid)

        await self._push_user_list()
        return uid

    # ── chat ──────────────────────────────────────────────────────────────────

    async def _on_chat(self, sender_uid: str, msg: dict):
        nick    = msg.get("nick", "?")
        text    = msg.get("msg", "")
        msg_id  = msg.get("msg_id") or f"{sender_uid[:8]}_{int(time.time()*1000)}"

        if self.chat_logger:
            self.chat_logger.add_message(sender_uid, nick, text, msg_id)

        dp = self.dp_cache.get(sender_uid, msg.get("dp", ""))

        pkt = json.dumps({
            "type": "chat", "uid": sender_uid,
            "nick": nick, "msg": text, "msg_id": msg_id, "dp": dp,
        })
        await self._broadcast(pkt, exclude_uid=sender_uid)
        # NOTE: No Eel echo needed — the host browser receives messages
        # via its own WebSocket connection (handled by _broadcast).

    # ── file ──────────────────────────────────────────────────────────────────

    async def _on_file(self, sender_uid: str, msg: dict):
        """A client is uploading a file – save it and relay to all peers."""
        nick     = msg.get("nick", "?")
        filename = msg.get("filename", "file")
        ext      = msg.get("ext", "")
        b64data  = msg.get("data", "")
        msg_id   = msg.get("msg_id", "")

        # Save to hub_downloads/
        save_dir  = "hub_downloads"
        os.makedirs(save_dir, exist_ok=True)
        save_path = os.path.join(save_dir, filename)

        chat_msg = f"📎 Shared a file: '{filename}'"
        b64_img  = ""

        try:
            raw = base64.b64decode(b64data)
            with open(save_path, "wb") as fh:
                fh.write(raw)

            if ext in ("png", "jpg", "jpeg", "gif", "bmp"):
                chat_msg = f"[IMAGE_PREVIEW]|{save_path}"
                b64_img  = "data:image/jpeg;base64," + base64.b64encode(raw).decode()
            elif ext in ("mp4", "mkv", "avi", "mov"):
                chat_msg = f"[VIDEO_PREVIEW]|{save_path}|"
        except Exception as exc:
            print(f"[Network] File save error: {exc}")

        if self.chat_logger:
            self.chat_logger.add_message(sender_uid, nick, chat_msg, msg_id)

        # Relay the full file packet to all other peers
        relay_pkt = json.dumps(msg)
        await self._broadcast(relay_pkt, exclude_uid=sender_uid)
        # NOTE: Host browser receives the file via its WS connection

    # ── delete message ────────────────────────────────────────────────────────

    async def _on_delete_msg(self, sender_uid: str, msg: dict):
        msg_id = msg.get("msg_id", "")
        if not msg_id:
            return
        if self.chat_logger:
            self.chat_logger.delete_message(msg_id)
        pkt = json.dumps({"type": "delete_msg", "msg_id": msg_id})
        await self._broadcast(pkt, exclude_uid=sender_uid)

    # ── delivered / seen / reactions ───────────────────────────────────────────

    async def _on_msg_delivered(self, sender_uid: str, msg: dict):
        """A peer confirms they received a message → forward ACK to original sender."""
        msg_id = msg.get("msg_id", "")
        if not msg_id:
            return
        # Find the message to know the original sender
        original_uid = None
        if self.chat_logger:
            m = self.chat_logger.get_message(msg_id)
            if m:
                original_uid = m.get("uid")
        if not original_uid:
            return
        # Send delivery ACK to original sender
        pkt = json.dumps({
            "type": "msg_delivered", "msg_id": msg_id,
            "delivered_by": sender_uid,
        })
        peer = self.connected_peers.get(original_uid)
        if peer and peer.get("ws"):
            try:
                await peer["ws"].send(pkt)
            except Exception:
                pass

    async def _on_msg_seen(self, sender_uid: str, msg: dict):
        """A peer signals they scrolled a message into view → forward to sender."""
        msg_id = msg.get("msg_id", "")
        if not msg_id:
            return
        # Persist
        original_uid = None
        if self.chat_logger:
            self.chat_logger.mark_seen(msg_id, sender_uid)
            m = self.chat_logger.get_message(msg_id)
            if m:
                original_uid = m.get("uid")
        if not original_uid:
            return
        # Build seen-by list with dp/nick for the sender's UI
        seen_list = []
        if self.chat_logger:
            m = self.chat_logger.get_message(msg_id)
            if m:
                for uid in m.get("seen_by", []):
                    peer = self.connected_peers.get(uid, {})
                    seen_list.append({
                        "uid": uid,
                        "nick": peer.get("nick", "?"),
                        "dp": self.dp_cache.get(uid, ""),
                    })
        pkt = json.dumps({
            "type": "msg_seen", "msg_id": msg_id,
            "seen_by": seen_list,
        })
        peer = self.connected_peers.get(original_uid)
        if peer and peer.get("ws"):
            try:
                await peer["ws"].send(pkt)
            except Exception:
                pass

    async def _on_msg_react(self, sender_uid: str, msg: dict):
        """A peer adds or removes a reaction."""
        msg_id = msg.get("msg_id", "")
        emoji  = msg.get("emoji", "")
        action = msg.get("action", "add")  # "add" or "remove"
        if not msg_id or not emoji:
            return
        # Persist
        if self.chat_logger:
            if action == "add":
                self.chat_logger.add_reaction(msg_id, sender_uid, emoji)
            else:
                self.chat_logger.remove_reaction(msg_id, sender_uid, emoji)
        # Build full reactions dict for this message
        reactions = {}
        if self.chat_logger:
            m = self.chat_logger.get_message(msg_id)
            if m:
                reactions = m.get("reactions", {})
        # Resolve UIDs to nick/dp for the UI
        resolved = {}
        for em, uids in reactions.items():
            resolved[em] = []
            for uid in uids:
                peer = self.connected_peers.get(uid, {})
                resolved[em].append({
                    "uid": uid,
                    "nick": peer.get("nick", "?"),
                    "dp": self.dp_cache.get(uid, ""),
                })
        pkt = json.dumps({
            "type": "msg_react", "msg_id": msg_id,
            "reactions": resolved,
        })
        await self._broadcast(pkt)

    async def _on_msg_edit(self, sender_uid: str, msg: dict):
        """A user edits their own message text."""
        msg_id  = msg.get("msg_id", "")
        new_msg = msg.get("new_msg", "")
        if not msg_id or not new_msg:
            return
        # Verify sender owns the message
        if self.chat_logger:
            m = self.chat_logger.get_message(msg_id)
            if not m or m.get("uid") != sender_uid:
                return
            self.chat_logger.edit_message(msg_id, new_msg)
        pkt = json.dumps({
            "type": "msg_edit", "msg_id": msg_id,
            "new_msg": new_msg, "uid": sender_uid,
        })
        await self._broadcast(pkt, exclude_uid=sender_uid)

    # ── profile ───────────────────────────────────────────────────────────────

    async def _on_profile_update(self, sender_uid: str, msg: dict):
        nick = msg.get("nick", "")
        dp   = msg.get("dp", "")
        bio  = msg.get("bio", "")

        if sender_uid in self.connected_peers:
            self.connected_peers[sender_uid].update({"nick": nick, "bio": bio, "dp": dp})
        self.dp_cache[sender_uid] = dp

        pkt = json.dumps({
            "type": "profile_update",
            "uid": sender_uid, "nick": nick, "dp": dp, "bio": bio,
        })
        await self._broadcast(pkt, exclude_uid=sender_uid)
        await self._push_user_list()

    # ── status ────────────────────────────────────────────────────────────────

    async def _on_status_update(self, sender_uid: str, msg: dict):
        status = msg.get("status", "online")
        if sender_uid in self.connected_peers:
            self.connected_peers[sender_uid]["status"] = status
        pkt = json.dumps({
            "type": "status_update", "uid": sender_uid, "status": status,
        })
        await self._broadcast(pkt, exclude_uid=sender_uid)

    # ── stream events ─────────────────────────────────────────────────────────

    async def _on_stream_event(self, sender_uid: str, is_live: bool):
        if sender_uid in self.connected_peers:
            self.connected_peers[sender_uid]["is_live"] = is_live
        pkt = json.dumps({
            "type": "stream_start" if is_live else "stream_stop",
            "uid": sender_uid,
        })
        await self._broadcast(pkt, exclude_uid=sender_uid)
        await self._push_user_list()

    async def _on_stream_frame(self, sender_uid: str, msg: dict):
        """
        Host received a screen-share JPEG frame from a peer (base64).
        Forward to all other peers who are watching that UID.
        The SFU does NOT decode/re-encode – pure relay.
        """
        pkt = json.dumps(msg)
        await self._broadcast(pkt, exclude_uid=sender_uid)
        # If host is also "watching" locally, show it
        b64 = msg.get("frame", "")
        if b64:
            import base64 as _b64
            try:
                raw_jpg = _b64.b64decode(b64)
                self.app.render_video_frame(raw_jpg)
            except Exception:
                pass

    # ── secondary host ────────────────────────────────────────────────────────

    async def _on_set_secondary(self, sender_uid: str, msg: dict):
        target_uid = msg.get("target_uid", "")
        if not target_uid or target_uid not in self.connected_peers:
            return
        self.sec_host_uid = target_uid
        nick = self.connected_peers[target_uid].get("nick", "?")
        # Notify the target peer
        target_ws = self.connected_peers[target_uid].get("ws")
        if target_ws:
            try:
                await target_ws.send(json.dumps({"type": "you_are_secondary"}))
            except Exception:
                pass
        # Broadcast announcement
        pkt = json.dumps({
            "type": "chat", "uid": "SYSTEM", "nick": "System",
            "msg": f"🛡️ {nick} is now the Secondary Host.", "msg_id": "",
        })
        await self._broadcast(pkt)

    # ── disconnect ────────────────────────────────────────────────────────────

    async def _on_disconnect(self, uid: str):
        if uid not in self.connected_peers:
            return
        nick = self.connected_peers[uid].get("nick", "Someone")
        del self.connected_peers[uid]

        # Close WebRTC connection
        pc = self._peer_connections.pop(uid, None)
        if pc:
            try:
                await pc.close()
            except Exception:
                pass

        # Remove published tracks
        self._published_tracks.pop(uid, None)

        pkt = json.dumps({
            "type": "chat", "uid": "SYSTEM", "nick": "System",
            "msg": f"{nick} left the room.", "msg_id": "",
        })
        await self._broadcast(pkt)
        await self._push_user_list()

    # ════════════════════════════════════════════════════════════════════════
    #  WebRTC SFU (aiortc)
    # ════════════════════════════════════════════════════════════════════════

    async def _on_webrtc_offer(self, uid: str, ws, msg: dict):
        """
        Browser sends its RTCPeerConnection offer.
        We create a server-side RTCPeerConnection, subscribe to the peer's
        incoming track(s) via MediaRelay, attach all currently-published
        tracks from other peers, then return our answer.
        """
        if not _AIORTC_OK:
            await ws.send(json.dumps({
                "type": "error",
                "msg": "aiortc not installed on server – voice unavailable.",
            }))
            return

        offer_sdp = msg.get("sdp", "")
        if not offer_sdp:
            return

        # Close any stale connection for this peer
        old_pc = self._peer_connections.pop(uid, None)
        if old_pc:
            try:
                await old_pc.close()
            except Exception:
                pass
        self._published_tracks.pop(uid, None)

        pc = RTCPeerConnection()
        self._peer_connections[uid] = pc

        # ── Track reception ──────────────────────────────────────────────
        @pc.on("track")
        async def on_track(track):
            print(f"[SFU] {uid} publishing {track.kind} track")
            subscribed = self._relay.subscribe(track, buffered=False)
            if uid not in self._published_tracks:
                self._published_tracks[uid] = []
            self._published_tracks[uid].append((track.kind, subscribed))
            # Offer the new track to every already-connected peer
            asyncio.create_task(
                self._push_new_track_to_all(uid, track.kind, subscribed)
            )

        @pc.on("iceconnectionstatechange")
        async def on_ice_change():
            state = pc.iceConnectionState
            print(f"[SFU] ICE state for {uid}: {state}")
            if state in ("failed", "closed"):
                await self._on_disconnect(uid)

        # ── Add existing tracks from other peers to the new PC ───────────
        for other_uid, track_list in self._published_tracks.items():
            if other_uid == uid:
                continue
            for _kind, relay_track in track_list:
                pc.addTrack(relay_track)

        # ── Process offer → create answer ────────────────────────────────
        await pc.setRemoteDescription(
            RTCSessionDescription(sdp=offer_sdp, type="offer")
        )
        answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)

        # Wait for ICE gathering (aiortc bundles candidates into the SDP)
        for _ in range(80):   # up to 8 seconds
            if pc.iceGatheringState == "complete":
                break
            await asyncio.sleep(0.1)

        await ws.send(json.dumps({
            "type": "webrtc_answer",
            "sdp":  pc.localDescription.sdp,
        }))
        print(f"[SFU] Answer sent to {uid}")

    async def _push_new_track_to_all(
        self, source_uid: str, kind: str, relay_track
    ):
        """
        Renegotiate with every OTHER existing peer so they receive the
        newly-published track.  Sends a new offer; peer responds with
        webrtc_renegotiate_answer.
        """
        for uid, pc in list(self._peer_connections.items()):
            if uid == source_uid:
                continue
            peer = self.connected_peers.get(uid)
            if not peer:
                continue
            ws = peer.get("ws")
            if not ws:
                continue
            try:
                pc.addTrack(relay_track)
                offer = await pc.createOffer()
                await pc.setLocalDescription(offer)
                for _ in range(40):
                    if pc.iceGatheringState == "complete":
                        break
                    await asyncio.sleep(0.1)
                await ws.send(json.dumps({
                    "type": "webrtc_renegotiate",
                    "sdp":  pc.localDescription.sdp,
                }))
            except Exception as exc:
                print(f"[SFU] Renegotiation error → {uid}: {exc}")

    async def _on_webrtc_renego_answer(self, uid: str, msg: dict):
        """Browser answered our renegotiation offer."""
        pc = self._peer_connections.get(uid)
        if not pc:
            return
        sdp = msg.get("sdp", "")
        if not sdp:
            return
        try:
            await pc.setRemoteDescription(
                RTCSessionDescription(sdp=sdp, type="answer")
            )
        except Exception as exc:
            print(f"[SFU] Renego answer error ({uid}): {exc}")

    async def _on_webrtc_ice(self, uid: str, msg: dict):
        """
        Handle trickle ICE candidates from the browser.
        (Most LAN setups won't need trickle ICE because aiortc bundles
         all candidates in the SDP, but we handle it for robustness.)
        """
        pc = self._peer_connections.get(uid)
        if not pc:
            return
        candidate_str = msg.get("candidate", "")
        sdp_mid        = msg.get("sdpMid", "0")
        sdp_m_idx      = msg.get("sdpMLineIndex", 0)
        if not candidate_str:
            return
        try:
            from aiortc.sdp import candidate_from_sdp
            # candidate_str is typically "candidate:foundation ..."
            sdp_line = candidate_str
            if sdp_line.startswith("candidate:"):
                sdp_line = sdp_line[len("candidate:"):]
            cand = candidate_from_sdp(sdp_line)
            cand.sdpMid        = sdp_mid
            cand.sdpMLineIndex = sdp_m_idx
            await pc.addIceCandidate(cand)
        except Exception as exc:
            # Non-fatal – the main SDP-bundled candidates handle connectivity
            print(f"[SFU] ICE candidate note ({uid}): {exc}")

    # ════════════════════════════════════════════════════════════════════════
    #  BROADCAST / USER-LIST HELPERS
    # ════════════════════════════════════════════════════════════════════════

    async def _broadcast(self, payload: str, exclude_uid: str | None = None):
        for uid, peer in list(self.connected_peers.items()):
            if uid == exclude_uid:
                continue
            ws = peer.get("ws")
            if ws:
                try:
                    await ws.send(payload)
                except Exception:
                    pass

    async def _push_user_list(self):
        """Send updated user list to all clients AND refresh host UI."""
        ul  = self._build_user_list()
        pkt = json.dumps({"type": "user_list", "users": ul})
        await self._broadcast(pkt)
        # Update host's own UI
        self.app.update_user_list_ui(self._to_parsed_list(ul))

    async def _kick(self, uid: str, reason: str):
        peer = self.connected_peers.get(uid)
        if peer:
            ws = peer.get("ws")
            if ws:
                try:
                    await ws.send(json.dumps({"type": "rejected", "reason": reason}))
                    await ws.close()
                except Exception:
                    pass
        await self._on_disconnect(uid)

    def _build_user_list(self) -> list:
        users = []
        for uid, peer in self.connected_peers.items():
            users.append({
                "uid":    uid,
                "nick":   peer["nick"],
                "isLive": peer.get("is_live", False),
                "dp":     self.dp_cache.get(uid, ""),
                "bio":    peer.get("bio", ""),
                "status": peer.get("status", "online"),
                "isHost": peer.get("is_host", False),
            })
        return users

    @staticmethod
    def _to_parsed_list(user_dicts: list) -> list:
        """
        Convert from JSON user-list format to the legacy
        [uid, nick, live_str, dp, bio, status] format that
        WebBridge.update_user_list_ui() expects.
        """
        return [
            [
                u["uid"],
                u["nick"],
                "1" if u.get("isLive") else "0",
                u.get("dp", ""),
                u.get("bio", ""),
                u.get("status", "online"),
            ]
            for u in user_dicts
        ]