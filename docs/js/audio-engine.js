/**
 * Harmonium Audio Engine
 * Synthesizes authentic harmonium sounds using Web Audio API.
 * Uses additive synthesis with reed-like harmonics and bellows pressure control.
 */

class HarmoniumAudioEngine {
    constructor() {
        this.ctx = null;
        this.masterGain = null;
        this.bellowsGain = null;
        this.compressor = null;
        this.convolver = null;
        this.activeVoices = new Map();
        this.activeDrones = new Map();
        this.bellowsPressure = 0;
        this.stops = {
            principal: true,
            octave: false,
            tremolo: false,
            drone: false
        };
        this.baseOctave = 4;

        // Note frequencies (equal temperament, A4 = 440Hz)
        this.noteFreqs = {
            'C': 261.63, 'C#': 277.18, 'D': 293.66, 'D#': 311.13,
            'E': 329.63, 'F': 349.23, 'F#': 369.99, 'G': 392.00,
            'G#': 415.30, 'A': 440.00, 'A#': 466.16, 'B': 493.88,
            'C5': 523.25, 'C#5': 554.37, 'D5': 587.33, 'D#5': 622.25,
            'E5': 659.26
        };

        // Drone frequencies (in Indian classical music context)
        this.droneFreqs = {
            'Sa': 261.63,      // C4
            'Pa': 392.00,      // G4
            'Ma': 349.23,      // F4
            'SaLow': 130.81    // C3
        };

        // Reed harmonic profiles for different stops
        this.harmonicProfiles = {
            principal: [
                { ratio: 1, amp: 1.0, detune: 0 },
                { ratio: 2, amp: 0.7, detune: 1.5 },
                { ratio: 3, amp: 0.45, detune: -1 },
                { ratio: 4, amp: 0.3, detune: 2 },
                { ratio: 5, amp: 0.15, detune: -1.5 },
                { ratio: 6, amp: 0.1, detune: 1 },
                { ratio: 7, amp: 0.06, detune: -0.5 },
                { ratio: 8, amp: 0.04, detune: 1.5 },
            ],
            octave: [
                { ratio: 2, amp: 0.9, detune: 0 },
                { ratio: 4, amp: 0.6, detune: 2 },
                { ratio: 6, amp: 0.35, detune: -1 },
                { ratio: 8, amp: 0.2, detune: 1.5 },
                { ratio: 10, amp: 0.1, detune: -2 },
            ],
            tremolo: [
                { ratio: 1, amp: 1.0, detune: 6 },
                { ratio: 1, amp: 1.0, detune: -6 },
                { ratio: 2, amp: 0.5, detune: 8 },
                { ratio: 2, amp: 0.5, detune: -8 },
                { ratio: 3, amp: 0.3, detune: 4 },
                { ratio: 3, amp: 0.3, detune: -4 },
            ]
        };
    }

    async init() {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();

        // Master chain: voices -> bellows gain -> compressor -> convolver -> master -> output
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 0.7;

        this.bellowsGain = this.ctx.createGain();
        this.bellowsGain.gain.value = 0;

        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -24;
        this.compressor.knee.value = 12;
        this.compressor.ratio.value = 4;
        this.compressor.attack.value = 0.003;
        this.compressor.release.value = 0.15;

        // Create reverb
        this.convolver = this.ctx.createConvolver();
        this.convolver.buffer = await this.createReverbIR(1.8, 2.5);

        const reverbGain = this.ctx.createGain();
        reverbGain.gain.value = 0.15;

        const dryGain = this.ctx.createGain();
        dryGain.gain.value = 0.85;

        // Routing
        this.bellowsGain.connect(this.compressor);
        this.compressor.connect(dryGain);
        this.compressor.connect(this.convolver);
        this.convolver.connect(reverbGain);
        dryGain.connect(this.masterGain);
        reverbGain.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);
    }

    async createReverbIR(duration, decay) {
        const rate = this.ctx.sampleRate;
        const length = rate * duration;
        const ir = this.ctx.createBuffer(2, length, rate);

        for (let ch = 0; ch < 2; ch++) {
            const data = ir.getChannelData(ch);
            for (let i = 0; i < length; i++) {
                data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
            }
        }
        return ir;
    }

    getFrequency(noteName) {
        const baseFreq = this.noteFreqs[noteName];
        if (!baseFreq) return 440;

        // Adjust for octave (noteFreqs are defined for octave 4)
        const octaveShift = this.baseOctave - 4;
        return baseFreq * Math.pow(2, octaveShift);
    }

    setBellowsPressure(pressure) {
        this.bellowsPressure = Math.max(0, Math.min(1, pressure));
        const now = this.ctx ? this.ctx.currentTime : 0;

        if (this.bellowsGain) {
            // Non-linear mapping for more natural feel
            const volume = Math.pow(this.bellowsPressure, 0.7) * 0.8;
            this.bellowsGain.gain.setTargetAtTime(volume, now, 0.03);
        }
    }

    noteOn(noteName) {
        if (!this.ctx || this.activeVoices.has(noteName)) return;

        const freq = this.getFrequency(noteName);
        const voice = this.createVoice(freq);
        this.activeVoices.set(noteName, voice);

        // Start all oscillators
        voice.oscillators.forEach(osc => osc.start());

        // Gentle attack
        const now = this.ctx.currentTime;
        voice.gainNode.gain.setValueAtTime(0, now);
        voice.gainNode.gain.linearRampToValueAtTime(1, now + 0.02);
    }

    noteOff(noteName) {
        const voice = this.activeVoices.get(noteName);
        if (!voice) return;

        const now = this.ctx.currentTime;

        // Gentle release
        voice.gainNode.gain.setTargetAtTime(0, now, 0.08);

        // Clean up after release
        setTimeout(() => {
            voice.oscillators.forEach(osc => {
                try { osc.stop(); } catch (e) {}
            });
        }, 300);

        this.activeVoices.delete(noteName);
    }

    createVoice(frequency) {
        const oscillators = [];
        const gainNode = this.ctx.createGain();
        gainNode.gain.value = 0;

        // Add a subtle low-pass filter for warmth
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = Math.min(frequency * 8, 8000);
        filter.Q.value = 0.7;

        // Create oscillators based on active stops
        const activeProfiles = [];
        if (this.stops.principal) activeProfiles.push(...this.harmonicProfiles.principal);
        if (this.stops.octave) activeProfiles.push(...this.harmonicProfiles.octave);
        if (this.stops.tremolo) activeProfiles.push(...this.harmonicProfiles.tremolo);

        // If no stops active, use principal
        if (activeProfiles.length === 0) {
            activeProfiles.push(...this.harmonicProfiles.principal);
        }

        // Scale amplitude based on number of active stops
        const stopCount = Object.values(this.stops).filter(v => v && v !== this.stops.drone).length || 1;
        const ampScale = 1 / Math.sqrt(stopCount);

        activeProfiles.forEach(harmonic => {
            const osc = this.ctx.createOscillator();
            const harmonicGain = this.ctx.createGain();

            osc.type = 'sine';
            osc.frequency.value = frequency * harmonic.ratio;
            osc.detune.value = harmonic.detune + (Math.random() - 0.5) * 2;

            harmonicGain.gain.value = harmonic.amp * ampScale * 0.15;

            osc.connect(harmonicGain);
            harmonicGain.connect(filter);
            oscillators.push(osc);
        });

        // Add a very subtle noise for air/breath character
        const noiseGain = this.ctx.createGain();
        noiseGain.gain.value = 0.008;
        const noiseFilter = this.ctx.createBiquadFilter();
        noiseFilter.type = 'bandpass';
        noiseFilter.frequency.value = frequency * 2;
        noiseFilter.Q.value = 2;

        const bufferSize = this.ctx.sampleRate * 0.5;
        const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const noiseData = noiseBuffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            noiseData[i] = Math.random() * 2 - 1;
        }
        const noise = this.ctx.createBufferSource();
        noise.buffer = noiseBuffer;
        noise.loop = true;
        noise.connect(noiseFilter);
        noiseFilter.connect(noiseGain);
        noiseGain.connect(filter);
        noise.start();
        oscillators.push(noise);

        filter.connect(gainNode);
        gainNode.connect(this.bellowsGain);

        return { oscillators, gainNode, filter };
    }

    toggleDrone(droneName) {
        if (this.activeDrones.has(droneName)) {
            // Stop drone
            const drone = this.activeDrones.get(droneName);
            const now = this.ctx.currentTime;
            drone.gainNode.gain.setTargetAtTime(0, now, 0.3);
            setTimeout(() => {
                drone.oscillators.forEach(osc => {
                    try { osc.stop(); } catch (e) {}
                });
            }, 1000);
            this.activeDrones.delete(droneName);
            return false;
        } else {
            // Start drone
            const freq = this.droneFreqs[droneName];
            if (!freq) return false;

            const octaveShift = this.baseOctave - 4;
            const adjustedFreq = freq * Math.pow(2, octaveShift);

            const oscillators = [];
            const gainNode = this.ctx.createGain();
            gainNode.gain.value = 0;

            // Rich drone with slow beating
            const droneHarmonics = [
                { ratio: 1, amp: 0.12, detune: 0 },
                { ratio: 1, amp: 0.12, detune: 3 },  // Slight beating
                { ratio: 2, amp: 0.08, detune: -1 },
                { ratio: 2, amp: 0.08, detune: 4 },
                { ratio: 3, amp: 0.04, detune: 2 },
                { ratio: 4, amp: 0.02, detune: -2 },
            ];

            droneHarmonics.forEach(h => {
                const osc = this.ctx.createOscillator();
                const hGain = this.ctx.createGain();
                osc.type = 'sine';
                osc.frequency.value = adjustedFreq * h.ratio;
                osc.detune.value = h.detune;
                hGain.gain.value = h.amp;
                osc.connect(hGain);
                hGain.connect(gainNode);
                osc.start();
                oscillators.push(osc);
            });

            gainNode.connect(this.bellowsGain);

            const now = this.ctx.currentTime;
            gainNode.gain.setTargetAtTime(1, now, 0.3);

            this.activeDrones.set(droneName, { oscillators, gainNode });
            return true;
        }
    }

    setStop(stopName, active) {
        this.stops[stopName] = active;

        // Restart active voices with new stop configuration
        const currentNotes = [...this.activeVoices.keys()];
        currentNotes.forEach(note => {
            this.noteOff(note);
            this.noteOn(note);
        });
    }

    setOctave(octave) {
        this.baseOctave = Math.max(2, Math.min(6, octave));

        // Restart voices at new octave
        const currentNotes = [...this.activeVoices.keys()];
        currentNotes.forEach(note => {
            this.noteOff(note);
            this.noteOn(note);
        });
    }

    resume() {
        if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume();
        }
    }
}
