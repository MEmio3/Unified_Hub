import json
import os
import re

class ChatLogger:
    """Saves and Loads chat history based on the unique Room Code."""
    def __init__(self, room_code):
        self.room_code = room_code
        # Strip characters that are illegal in Windows filenames: \ / : * ? " < > |
        safe_code = re.sub(r'[\\/:*?"<>|]', '_', str(room_code))
        # Auto-create the logs folder
        os.makedirs("logs", exist_ok=True)
        self.filepath = os.path.join("logs", f"chat_log_{safe_code}.json")
        self.history = []
        self.load()

    def load(self):
        if os.path.exists(self.filepath):
            try:
                with open(self.filepath, 'r') as f:
                    self.history = json.load(f)
                
                # Auto-patch older messages that have empty msg_id
                needs_save = False
                import time
                import random
                import string
                for m in self.history:
                    if not m.get("msg_id"):
                        rand_str = ''.join(random.choices(string.ascii_lowercase + string.digits, k=5))
                        m["msg_id"] = f"patched_{int(time.time()*1000)}_{rand_str}"
                        needs_save = True
                
                if needs_save:
                    self.save()
            except:
                pass

    def save(self):
        with open(self.filepath, 'w') as f:
            json.dump(self.history[-100:], f, indent=4) # Keep the last 100 messages

    def add_message(self, uid, nick, msg, msg_id=None):
        self.history.append({
            "uid": uid, "nick": nick, "msg": msg,
            "msg_id": msg_id or "",
            "reactions": {},   # {emoji: [uid, ...]}
            "seen_by": [],     # [uid, ...]
        })
        self.save()

    def get_message(self, msg_id):
        """Find a message entry by msg_id."""
        for m in self.history:
            if m.get("msg_id") == msg_id:
                return m
        return None

    def add_reaction(self, msg_id, uid, emoji):
        m = self.get_message(msg_id)
        if not m:
            return
        if "reactions" not in m:
            m["reactions"] = {}
        if emoji not in m["reactions"]:
            m["reactions"][emoji] = []
        if uid not in m["reactions"][emoji]:
            m["reactions"][emoji].append(uid)
        self.save()

    def remove_reaction(self, msg_id, uid, emoji):
        m = self.get_message(msg_id)
        if not m or "reactions" not in m:
            return
        if emoji in m["reactions"] and uid in m["reactions"][emoji]:
            m["reactions"][emoji].remove(uid)
            if not m["reactions"][emoji]:
                del m["reactions"][emoji]
        self.save()

    def mark_seen(self, msg_id, uid):
        m = self.get_message(msg_id)
        if not m:
            return
        if "seen_by" not in m:
            m["seen_by"] = []
        if uid not in m["seen_by"]:
            m["seen_by"].append(uid)
            self.save()

    def edit_message(self, msg_id, new_msg):
        m = self.get_message(msg_id)
        if m:
            m["msg"] = new_msg
            self.save()

    def delete_message(self, msg_id):
        """Remove a message by its msg_id from history and persist."""
        if not msg_id:
            return
        self.history = [m for m in self.history if m.get("msg_id") != msg_id]
        self.save()