# Unified Hub

Unified Hub is a powerful, decentralized Voice & Text Chat Application built for local networks. It leverages a unique hybrid architecture combining Electron for the desktop interface, Python for core logic, and native browser WebRTC for high-quality, low-latency audio and video communication.

## Key Features

- **Peer-to-Peer & SFU Architecture:** Runs a local Selective Forwarding Unit (SFU) using Python's `aiortc`, allowing users to host rooms directly on their machine without relying on external cloud servers.
- **High-Quality Audio & Video:** Utilizes browser-native WebRTC for echo cancellation, automatic gain control, Opus decoding, and seamless audio/video streaming.
- **Rich Text Chat:** Supports real-time text messaging, inline image and video previews, file sharing, message editing, deletion, and emoji reactions.
- **Screen Sharing:** Native screen capture via Python (`mss` and `opencv`) with frames multiplexed over a reliable WebSocket channel.
- **Host Migration:** Built-in support for Secondary Host delegation, allowing seamless room migration if the primary host leaves.
- **Fully Offline Capable:** Designed to work 100% locally over a LAN—no STUN/TURN or external API dependencies required.

## Technology Stack

- **Frontend:** HTML5, CSS3, Vanilla JavaScript, WebRTC API
- **App Container:** Electron, Node.js
- **Backend Core:** Python 3, Eel (for Python-to-JS bridging), `websockets`
- **Media & Networking:** `aiortc` (WebRTC routing), `mss` + `opencv-python` (Screen capture)

## Prerequisites

To run Unified Hub, you need the following installed on your system:
- **Python 3.8+**
- **Node.js** (and `npm`)

## Installation and Usage

For Windows users, getting started is as simple as running the included batch script:

1. Clone or download the repository.
2. Double-click **`run.bat`**.

The batch script will automatically:
- Install the required Python dependencies (`eel`, `websockets`, `aiortc`, `mss`, `opencv-python`, `Pillow`, etc.).
- Install the required Node.js modules (Electron).
- Clean up any stale processes on the required ports.
- Launch the Electron application.

Once launched, you can choose to **Host a Room** and share your IP/Port/Password with friends on your local network, or **Join a Room** using the credentials provided by a host.

## Development

If you prefer to start the application manually:

1. **Install Python dependencies:**
   ```bash
   pip install eel websockets aiortc mss opencv-python Pillow numpy pygetwindow pywin32
   ```
2. **Install Node dependencies:**
   ```bash
   npm install
   ```
3. **Run the app:**
   ```bash
   npm start
   ```

*(Note: Building into a distributable executable can be done via `npm run build` using electron-builder, as defined in `package.json`.)*
