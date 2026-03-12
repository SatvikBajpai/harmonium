#!/bin/bash
# Harmonium Setup Script
# Builds the accelerometer sensor and installs dependencies

set -e

echo ""
echo "  ♪ Harmonium Setup"
echo "  ─────────────────────────────────"
echo ""

# Check for Python 3
if ! command -v python3 &> /dev/null; then
    echo "  ✗ Python 3 is required but not installed."
    exit 1
fi

echo "  ✓ Python 3 found"

# Install Python dependencies
echo "  Installing Python dependencies..."
pip3 install -r requirements.txt --quiet 2>/dev/null || pip install -r requirements.txt --quiet 2>/dev/null
echo "  ✓ Dependencies installed"

# Build accelerometer sensor (optional)
if command -v swiftc &> /dev/null; then
    echo "  Building accelerometer sensor..."
    swiftc -O sensor/accelerometer.swift -o sensor/accelerometer 2>/dev/null && {
        chmod +x sensor/accelerometer
        echo "  ✓ Accelerometer sensor built"
    } || {
        echo "  ⚠ Sensor build failed (will use mouse/trackpad fallback)"
    }
else
    echo "  ⚠ Swift compiler not found (will use mouse/trackpad fallback)"
fi

echo ""
echo "  Setup complete! Run with:"
echo "    python3 harmonium.py"
echo ""
