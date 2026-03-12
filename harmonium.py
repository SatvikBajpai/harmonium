#!/usr/bin/env python3
"""
Harmonium Server
Serves the web UI and bridges Mac accelerometer data via WebSocket.
"""

import asyncio
import http.server
import json
import os
import signal
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path

# Try to import websockets, fall back gracefully
try:
    import websockets
    import websockets.asyncio.server
    HAS_WEBSOCKETS = True
except ImportError:
    HAS_WEBSOCKETS = False


STATIC_DIR = Path(__file__).parent / "static"
SENSOR_BINARY = Path(__file__).parent / "sensor" / "accelerometer"
SENSOR_SOURCE = Path(__file__).parent / "sensor" / "accelerometer.swift"
HOST = "127.0.0.1"
HTTP_PORT = 8787
WS_PORT = 8787  # Same port, different path


class HarmoniumHTTPHandler(http.server.SimpleHTTPRequestHandler):
    """Serves static files from the static/ directory."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def log_message(self, format, *args):
        # Suppress request logs for cleaner output
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


class SensorBridge:
    """Reads accelerometer data from the Swift binary."""

    def __init__(self):
        self.process = None
        self.latest_data = None
        self.running = False

    def build_sensor(self):
        """Compile the Swift accelerometer reader."""
        if SENSOR_BINARY.exists():
            return True

        if not SENSOR_SOURCE.exists():
            return False

        print("  Building accelerometer sensor...")
        try:
            result = subprocess.run(
                ["swiftc", "-O", str(SENSOR_SOURCE), "-o", str(SENSOR_BINARY)],
                capture_output=True,
                text=True,
                timeout=30,
            )
            if result.returncode == 0:
                os.chmod(str(SENSOR_BINARY), 0o755)
                print("  Sensor built successfully!")
                return True
            else:
                print(f"  Sensor build failed: {result.stderr.strip()}")
                return False
        except (subprocess.TimeoutExpired, FileNotFoundError):
            print("  Could not build sensor (swiftc not found or timed out)")
            return False

    def start(self):
        """Start reading from the accelerometer."""
        if not SENSOR_BINARY.exists():
            if not self.build_sensor():
                print("  Accelerometer not available - using mouse/trackpad fallback")
                return False

        try:
            self.process = subprocess.Popen(
                [str(SENSOR_BINARY)],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                bufsize=1,
            )
            self.running = True

            # Read sensor data in background thread
            thread = threading.Thread(target=self._read_loop, daemon=True)
            thread.start()
            return True

        except Exception as e:
            print(f"  Could not start sensor: {e}")
            return False

    def _read_loop(self):
        """Continuously read from sensor process."""
        while self.running and self.process:
            try:
                line = self.process.stdout.readline()
                if not line:
                    break
                data = json.loads(line.strip())
                if data.get("type") == "error":
                    print(f"  Sensor: {data.get('message', 'unknown error')}")
                    self.running = False
                    break
                self.latest_data = data
            except (json.JSONDecodeError, ValueError):
                continue

    def stop(self):
        """Stop the sensor process."""
        self.running = False
        if self.process:
            self.process.terminate()
            try:
                self.process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.process.kill()


sensor = SensorBridge()
ws_clients = set()


async def ws_handler(websocket):
    """Handle WebSocket connections."""
    ws_clients.add(websocket)
    try:
        async for message in websocket:
            # Handle any client messages if needed
            pass
    except websockets.exceptions.ConnectionClosed:
        pass
    finally:
        ws_clients.discard(websocket)


async def broadcast_sensor_data():
    """Periodically broadcast sensor data to all WebSocket clients."""
    while True:
        if sensor.latest_data and ws_clients:
            message = json.dumps(sensor.latest_data)
            disconnected = set()
            for client in ws_clients:
                try:
                    await client.send(message)
                except Exception:
                    disconnected.add(client)
            ws_clients -= disconnected
        await asyncio.sleep(1 / 30)  # 30 Hz


async def run_websocket_server():
    """Run the WebSocket server."""
    if not HAS_WEBSOCKETS:
        return

    async with websockets.asyncio.server.serve(
        ws_handler, HOST, WS_PORT + 1
    ) as server:
        await broadcast_sensor_data()


def run_http_server():
    """Run the HTTP server."""
    server = http.server.HTTPServer((HOST, HTTP_PORT), HarmoniumHTTPHandler)
    server.serve_forever()


def print_banner():
    """Print startup banner."""
    print()
    print("  \033[1;33m♪ Harmonium \033[0m")
    print("  \033[2m─────────────────────────────────\033[0m")
    print(f"  \033[1mOpen:\033[0m  http://{HOST}:{HTTP_PORT}")
    print()
    print("  \033[2mControls:\033[0m")
    print("  \033[2m  A-; keys     Play notes\033[0m")
    print("  \033[2m  Space        Hold bellows\033[0m")
    print("  \033[2m  Mouse Y      Bellows pressure\033[0m")
    print("  \033[2m  Tilt laptop  Bellows (if sensor available)\033[0m")
    print()


def main():
    print_banner()

    # Try to build and start sensor
    sensor_ok = sensor.start()
    if sensor_ok:
        print("  \033[32m✓\033[0m Accelerometer connected")
    else:
        print("  \033[33m⚠\033[0m Using mouse/trackpad for bellows control")
    print()

    # Start HTTP server in background thread
    http_thread = threading.Thread(target=run_http_server, daemon=True)
    http_thread.start()

    # Open browser
    webbrowser.open(f"http://{HOST}:{HTTP_PORT}")

    # Handle Ctrl+C
    def signal_handler(sig, frame):
        print("\n  \033[2mShutting down...\033[0m")
        sensor.stop()
        sys.exit(0)

    signal.signal(signal.SIGINT, signal_handler)

    # Run WebSocket server (or just keep alive)
    if HAS_WEBSOCKETS and sensor_ok:
        asyncio.run(run_websocket_server())
    else:
        print(f"  \033[2mPress Ctrl+C to stop\033[0m")
        try:
            while True:
                threading.Event().wait(1)
        except KeyboardInterrupt:
            signal_handler(None, None)


if __name__ == "__main__":
    main()
