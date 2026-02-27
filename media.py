"""
media.py — Screen capture & video thumbnail helpers (WebRTC edition)
=====================================================================

WHAT CHANGED
------------
• ALL PyAudio code REMOVED — browser-native WebRTC handles mic/speaker
• ALL Opus encode/decode REMOVED — browser uses built-in Opus in WebRTC
• ONLY screen-capture (mss + cv2) and video-thumbnail (cv2 + PIL) remain
• Module import is now instant — no more PortAudio probing or Opus DLL hunt
"""

import os

# ── Optional heavy imports (lazy-loaded where possible) ──────────────────────
try:
    import cv2
except ImportError:
    cv2 = None
    print("[Media] cv2 not installed — video thumbnails unavailable")

try:
    import numpy as np
except ImportError:
    np = None

try:
    import mss as _mss
except ImportError:
    _mss = None
    print("[Media] mss not installed — screen capture unavailable")

try:
    from PIL import Image
except ImportError:
    Image = None


class MediaManager:
    """
    Provides screen-capture JPEG frames and video-file thumbnail extraction.
    Audio is fully handled by browser WebRTC — this class has no audio methods.
    """

    def __init__(self):
        # Legacy attributes kept as no-ops so old code doesn't crash
        self.is_mic_muted = False
        self.is_deafened = False

    # ── Video file thumbnail ─────────────────────────────────────────────────

    def extract_video_frame(self, path):
        """Extract the first frame of a video file as a PIL Image."""
        if cv2 is None or Image is None:
            return None
        try:
            cap = cv2.VideoCapture(path)
            ret, frame = cap.read()
            cap.release()
            if ret:
                frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                return Image.fromarray(frame)
        except Exception:
            pass
        return None

    # ── Screen capture ───────────────────────────────────────────────────────

    def capture_screen_jpeg(self, max_width=1280, region=None, monitor_idx=1):
        """Capture a monitor or region as JPEG bytes."""
        if _mss is None or cv2 is None or np is None:
            return None
        try:
            with _mss.mss() as sct:
                if region:
                    sct_img = sct.grab(region)
                else:
                    if monitor_idx >= len(sct.monitors):
                        monitor_idx = 1
                    sct_img = sct.grab(sct.monitors[monitor_idx])
            img = np.array(sct_img)
            h, w = img.shape[:2]
            if w > max_width:
                scale = max_width / w
                img = cv2.resize(img, (int(w * scale), int(h * scale)))
            img_bgr = cv2.cvtColor(img, cv2.COLOR_BGRA2BGR)
            ok, enc = cv2.imencode('.jpg', img_bgr,
                                   [int(cv2.IMWRITE_JPEG_QUALITY), 40])
            if ok:
                return enc.tobytes()
        except Exception:
            pass
        return None

    def capture_monitor_thumb(self, monitor_idx=1, thumb_width=320):
        """Capture a monitor thumbnail as JPEG bytes."""
        if _mss is None or cv2 is None or np is None:
            return None
        try:
            with _mss.mss() as sct:
                if monitor_idx >= len(sct.monitors):
                    monitor_idx = 1
                sct_img = sct.grab(sct.monitors[monitor_idx])
            img = np.array(sct_img)
            h, w = img.shape[:2]
            scale = thumb_width / w
            img = cv2.resize(img, (thumb_width, max(1, int(h * scale))))
            img_bgr = cv2.cvtColor(img, cv2.COLOR_BGRA2BGR)
            _, enc = cv2.imencode('.jpg', img_bgr,
                                  [cv2.IMWRITE_JPEG_QUALITY, 55])
            return enc.tobytes()
        except Exception:
            pass
        return None