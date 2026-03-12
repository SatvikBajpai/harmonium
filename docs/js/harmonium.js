/**
 * Harmonium - Main Application
 * Handles keyboard input, sensor data, UI updates, and particle effects.
 */

(function () {
    'use strict';

    const engine = new HarmoniumAudioEngine();
    let initialized = false;
    let ws = null;
    let sensorConnected = false;
    let spacePressed = false;
    let mouseY = 0;
    let currentOctave = 4;
    let particleCtx = null;
    let particles = [];
    let animFrame = null;

    // Key-to-note mapping
    const keyMap = {
        'a': 'C', 's': 'D', 'd': 'E', 'f': 'F', 'g': 'G',
        'h': 'A', 'j': 'B', 'k': 'C5', 'l': 'D5', ';': 'E5',
        'w': 'C#', 'e': 'D#', 't': 'F#', 'y': 'G#', 'u': 'A#',
        'o': 'C#5', 'p': 'D#5'
    };

    const activeKeys = new Set();

    // --- Initialization ---
    async function init() {
        if (initialized) return;
        initialized = true;

        await engine.init();
        setupParticles();
        connectSensor();
        setupKeyboard();
        setupUI();
        animate();
    }

    // Start on first interaction
    document.addEventListener('click', init, { once: false });
    document.addEventListener('keydown', function firstKey(e) {
        init();
        document.removeEventListener('keydown', firstKey);
    });

    // --- Sensor Connection ---
    function connectSensor() {
        const statusDot = document.getElementById('sensor-status');

        // On GitHub Pages (or non-localhost), skip WebSocket — use mouse/spacebar
        const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
        if (!isLocal) {
            statusDot.className = 'status-dot fallback';
            return;
        }

        try {
            ws = new WebSocket(`ws://${location.hostname}:${parseInt(location.port) + 1}`);

            ws.onopen = () => {
                sensorConnected = true;
                statusDot.className = 'status-dot connected';
            };

            ws.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);
                    if (data.type === 'accelerometer') {
                        handleSensorData(data);
                    }
                } catch (e) {}
            };

            ws.onclose = () => {
                sensorConnected = false;
                statusDot.className = 'status-dot fallback';
                setTimeout(connectSensor, 3000);
            };

            ws.onerror = () => {
                sensorConnected = false;
                statusDot.className = 'status-dot fallback';
            };
        } catch (e) {
            statusDot.className = 'status-dot fallback';
        }
    }

    function handleSensorData(data) {
        // data.y represents forward/backward tilt
        // Map tilt angle to bellows pressure
        const tiltAngle = data.y || 0;
        const pressure = Math.min(1, Math.abs(tiltAngle) / 30);
        updateBellows(pressure, tiltAngle);
    }

    // --- Mouse/Trackpad Fallback ---
    document.addEventListener('mousemove', (e) => {
        mouseY = e.clientY / window.innerHeight;
        if (!sensorConnected && !spacePressed) {
            // Invert: top of screen = more pressure
            const pressure = 1 - mouseY;
            updateBellows(pressure * 0.8, (0.5 - mouseY) * 60);
        }
    });

    // --- Bellows Control ---
    function updateBellows(pressure, tiltDegrees) {
        engine.setBellowsPressure(pressure);

        // Update UI
        const fill = document.getElementById('bellows-fill');
        const tiltDisplay = document.getElementById('tilt-display');
        const bellowsLeft = document.getElementById('bellows-left');
        const bellowsRight = document.getElementById('bellows-right');

        fill.style.width = `${pressure * 100}%`;
        tiltDisplay.textContent = `${tiltDegrees.toFixed(1)}\u00B0`;

        if (pressure > 0.1) {
            bellowsLeft.classList.add('expanded');
            bellowsRight.classList.add('expanded');
        } else {
            bellowsLeft.classList.remove('expanded');
            bellowsRight.classList.remove('expanded');
        }

        // Spawn particles based on pressure
        if (pressure > 0.15) {
            const count = Math.floor(pressure * 3);
            for (let i = 0; i < count; i++) {
                spawnParticle(pressure);
            }
        }
    }

    // --- Keyboard Input ---
    function setupKeyboard() {
        document.addEventListener('keydown', (e) => {
            if (e.repeat) return;
            engine.resume();

            const key = e.key.toLowerCase();

            // Space = bellows
            if (key === ' ') {
                e.preventDefault();
                spacePressed = true;
                updateBellows(0.7, 0);
                return;
            }

            // Octave controls
            if (key === 'arrowleft') {
                changeOctave(-1);
                return;
            }
            if (key === 'arrowright') {
                changeOctave(1);
                return;
            }

            // Stop toggles (1-4)
            if (key >= '1' && key <= '4') {
                const stops = ['principal', 'octave', 'tremolo', 'drone'];
                toggleStop(stops[parseInt(key) - 1]);
                return;
            }

            // Note keys
            const note = keyMap[key];
            if (note && !activeKeys.has(key)) {
                activeKeys.add(key);
                engine.noteOn(note);
                highlightKey(key, true);
                updatePlayingState();
            }
        });

        document.addEventListener('keyup', (e) => {
            const key = e.key.toLowerCase();

            if (key === ' ') {
                spacePressed = false;
                if (!sensorConnected) {
                    updateBellows(1 - mouseY, (0.5 - mouseY) * 60);
                }
                return;
            }

            const note = keyMap[key];
            if (note) {
                activeKeys.delete(key);
                engine.noteOff(note);
                highlightKey(key, false);
                updatePlayingState();
            }
        });
    }

    function highlightKey(key, active) {
        const keyEl = document.querySelector(`.key[data-key="${key}"]`);
        if (keyEl) {
            keyEl.classList.toggle('active', active);
        }
    }

    function updatePlayingState() {
        const body = document.getElementById('harmonium-body');
        const isPlaying = activeKeys.size > 0 || engine.activeDrones.size > 0;
        body.classList.toggle('playing', isPlaying);
    }

    // --- UI Setup ---
    function setupUI() {
        // Stop buttons
        document.querySelectorAll('.stop-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                init();
                toggleStop(btn.dataset.stop);
            });
        });

        // Octave buttons
        document.querySelectorAll('.octave-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                init();
                changeOctave(parseInt(btn.dataset.octave));
            });
        });

        // Drone buttons
        document.querySelectorAll('.drone-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                init();
                const active = engine.toggleDrone(btn.dataset.drone);
                btn.classList.toggle('active', active);
                updatePlayingState();
            });
        });

        // Mouse/touch on keys
        document.querySelectorAll('.key').forEach(keyEl => {
            keyEl.addEventListener('mousedown', (e) => {
                e.preventDefault();
                init();
                const note = keyEl.dataset.note;
                const key = keyEl.dataset.key;
                if (note) {
                    activeKeys.add(key);
                    engine.noteOn(note);
                    highlightKey(key, true);
                    updatePlayingState();
                }
            });

            keyEl.addEventListener('mouseup', () => {
                const note = keyEl.dataset.note;
                const key = keyEl.dataset.key;
                if (note) {
                    activeKeys.delete(key);
                    engine.noteOff(note);
                    highlightKey(key, false);
                    updatePlayingState();
                }
            });

            keyEl.addEventListener('mouseleave', () => {
                const note = keyEl.dataset.note;
                const key = keyEl.dataset.key;
                if (note && activeKeys.has(key)) {
                    activeKeys.delete(key);
                    engine.noteOff(note);
                    highlightKey(key, false);
                    updatePlayingState();
                }
            });
        });
    }

    function toggleStop(stopName) {
        const btn = document.querySelector(`.stop-btn[data-stop="${stopName}"]`);
        const isActive = !engine.stops[stopName];
        engine.setStop(stopName, isActive);
        btn.classList.toggle('active', isActive);

        // Show/hide drone panel
        const dronePanel = document.getElementById('drone-panel');
        if (stopName === 'drone') {
            dronePanel.classList.toggle('hidden', !isActive);
        }
    }

    function changeOctave(delta) {
        currentOctave = Math.max(2, Math.min(6, currentOctave + delta));
        engine.setOctave(currentOctave);
        document.getElementById('octave-display').textContent = `Octave ${currentOctave}`;
    }

    // --- Particle System ---
    function setupParticles() {
        const canvas = document.getElementById('particle-canvas');
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        particleCtx = canvas.getContext('2d');

        window.addEventListener('resize', () => {
            canvas.width = window.innerWidth;
            canvas.height = window.innerHeight;
        });
    }

    function spawnParticle(intensity) {
        const harmoniumBody = document.getElementById('harmonium-body');
        const rect = harmoniumBody.getBoundingClientRect();

        particles.push({
            x: rect.left + Math.random() * rect.width,
            y: rect.top + rect.height * 0.3 + Math.random() * rect.height * 0.4,
            vx: (Math.random() - 0.5) * 2,
            vy: -(Math.random() * 2 + 0.5) * intensity,
            size: Math.random() * 3 + 1,
            life: 1,
            decay: Math.random() * 0.015 + 0.008,
            hue: 30 + Math.random() * 20, // amber range
        });
    }

    function animate() {
        if (!particleCtx) return;

        particleCtx.clearRect(0, 0, particleCtx.canvas.width, particleCtx.canvas.height);

        particles = particles.filter(p => {
            p.x += p.vx;
            p.y += p.vy;
            p.vy -= 0.02; // float upward
            p.life -= p.decay;

            if (p.life <= 0) return false;

            particleCtx.beginPath();
            particleCtx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
            particleCtx.fillStyle = `hsla(${p.hue}, 80%, 60%, ${p.life * 0.6})`;
            particleCtx.fill();

            // Glow
            particleCtx.beginPath();
            particleCtx.arc(p.x, p.y, p.size * p.life * 2, 0, Math.PI * 2);
            particleCtx.fillStyle = `hsla(${p.hue}, 80%, 60%, ${p.life * 0.15})`;
            particleCtx.fill();

            return true;
        });

        animFrame = requestAnimationFrame(animate);
    }

})();
