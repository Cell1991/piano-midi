import { MidiDeviceInfo, NoteSource } from '../types/midi';

export type NoteOnListener = (
  note: number,
  velocity: number,
  timestamp: number,
  source: NoteSource,
  audioDelaySec?: number
) => void;

export type NoteOffListener = (
  note: number,
  timestamp: number,
  source: NoteSource,
  audioDelaySec?: number
) => void;

export type SustainListener = (
  pressed: boolean,
  timestamp: number,
  source?: NoteSource,
  audioDelaySec?: number,
  value?: number
) => void;

export type DeviceChangeListener = (
  devices: MidiDeviceInfo[],
  supported: boolean,
  error?: string
) => void;

export type OutputDeviceChangeListener = (outputs: MidiDeviceInfo[]) => void;

/**
 * Zero-allocation, ultra-low-latency MIDI Input & Output engine.
 * Reads Web MIDI events directly into pre-allocated TypedArrays and optionally routes
 * playback/keyboard notes to external VSTs (Keyscape, Pianoteq, Garritan CFX via loopMIDI)
 * or hardware digital pianos via Web MIDI Output.
 */
export class MidiEngine {
  // Pre-allocated 128-key velocity buffer (0 = off, 1..127 = active velocity)
  public readonly keyVelocities = new Uint8Array(128);
  // Pre-allocated sustain state per note
  public readonly sustainedNotes = new Uint8Array(128);
  public sustainPedal = false;
  public sustainValue = 0;

  // Measured hardware MIDI callback latency in ms (performance.now() - event.timeStamp)
  public lastHardwareLatencyMs = 0;
  public lastEventTime = 0;

  private midiAccess: MIDIAccess | null = null;
  private selectedDeviceId: string | 'all' = 'all';
  private selectedOutputId: string | 'none' = 'none';
  private activeOutputPort: MIDIOutput | null = null;
  private lastInputDeviceName = '';

  private noteOnListeners = new Set<NoteOnListener>();
  private noteOffListeners = new Set<NoteOffListener>();
  private sustainListeners = new Set<SustainListener>();
  private deviceListeners = new Set<DeviceChangeListener>();
  private outputDeviceListeners = new Set<OutputDeviceChangeListener>();

  public async init(): Promise<{ supported: boolean; devices: MidiDeviceInfo[]; error?: string }> {
    if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
      const msg = 'Web MIDI API is not supported in this browser (Chrome / Edge / Opera recommended)';
      this.notifyDevices([], false, msg);
      this.notifyOutputs([]);
      return { supported: false, devices: [], error: msg };
    }

    try {
      this.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
      this.midiAccess.onstatechange = () => {
        this.attachInputs();
        this.refreshOutputs();
      };
      const devices = this.attachInputs();
      this.refreshOutputs();
      return { supported: true, devices };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to access MIDI devices';
      this.notifyDevices([], true, msg);
      this.notifyOutputs([]);
      return { supported: true, devices: [], error: msg };
    }
  }

  public setSelectedDevice(deviceId: string | 'all'): void {
    this.selectedDeviceId = deviceId;
    this.attachInputs();
  }

  public getSelectedDevice(): string | 'all' {
    return this.selectedDeviceId;
  }

  public setSelectedOutput(outputId: string | 'none'): void {
    // Silence previous output port cleanly before switching
    this.sendAllNotesOff();
    this.selectedOutputId = outputId;
    this.refreshOutputs();
  }

  public getSelectedOutput(): string | 'none' {
    return this.selectedOutputId;
  }

  private refreshOutputs(): MidiDeviceInfo[] {
    if (!this.midiAccess) {
      this.activeOutputPort = null;
      this.notifyOutputs([]);
      return [];
    }
    const outputs: MidiDeviceInfo[] = [];
    let matched: MIDIOutput | null = null;
    for (const output of this.midiAccess.outputs.values()) {
      outputs.push({
        id: output.id,
        name: output.name || 'Unknown MIDI Output',
        manufacturer: output.manufacturer || '',
        state: output.state,
      });
      if (this.selectedOutputId !== 'none' && output.id === this.selectedOutputId) {
        matched = output;
      }
    }
    if (this.selectedOutputId !== 'none' && !matched) {
      this.selectedOutputId = 'none';
    }
    this.activeOutputPort = matched;
    this.notifyOutputs(outputs);
    return outputs;
  }

  private shouldForwardOutput(source: NoteSource): boolean {
    if (!this.activeOutputPort) return false;
    if (source !== 'midi') return true;
    // Prevent echoing MIDI back into the exact same hardware piano that generated it
    const outName = (this.activeOutputPort.name || '').trim().toLowerCase();
    const inName = this.lastInputDeviceName.trim().toLowerCase();
    return !inName || outName !== inName;
  }

  public sendNoteOn(note: number, velocity: number): void {
    if (!this.activeOutputPort) return;
    try {
      this.activeOutputPort.send([0x90, note & 0x7f, Math.max(1, Math.min(127, velocity | 0))]);
    } catch {
      // Ignore disconnected output port errors
    }
  }

  public sendNoteOff(note: number): void {
    if (!this.activeOutputPort) return;
    try {
      this.activeOutputPort.send([0x80, note & 0x7f, 0]);
    } catch {
      // Ignore disconnected output port errors
    }
  }

  public sendSustain(pressed: boolean, value = pressed ? 127 : 0): void {
    if (!this.activeOutputPort) return;
    const clampedValue = Math.max(0, Math.min(127, Math.round(value)));
    try {
      this.activeOutputPort.send([0xb0, 64, clampedValue]);
    } catch {
      // Ignore
    }
  }

  public sendAllNotesOff(): void {
    if (!this.activeOutputPort) return;
    try {
      this.activeOutputPort.send([0xb0, 64, 0]); // Sustain pedal off
      this.activeOutputPort.send([0xb0, 123, 0]); // All Notes Off
      this.activeOutputPort.send([0xb0, 120, 0]); // All Sound Off
    } catch {
      // Ignore
    }
  }

  private attachInputs(): MidiDeviceInfo[] {
    if (!this.midiAccess) return [];
    const devices: MidiDeviceInfo[] = [];

    for (const input of this.midiAccess.inputs.values()) {
      devices.push({
        id: input.id,
        name: input.name || 'Unknown MIDI Device',
        manufacturer: input.manufacturer || '',
        state: input.state,
      });

      const shouldListen =
        this.selectedDeviceId === 'all' || this.selectedDeviceId === input.id;

      input.onmidimessage = shouldListen ? this.handleMidiMessage : null;
    }

    this.notifyDevices(devices, true);
    return devices;
  }

  private handleMidiMessage = (event: MIDIMessageEvent): void => {
    const data = event.data;
    if (!data || data.length < 2) return;
    const targetPort = event.target as MIDIInput | null;
    if (targetPort?.name) {
      this.lastInputDeviceName = targetPort.name;
    }

    const now = performance.now();
    // Clamp negative clock skew just in case browser timestamp differs slightly
    const delta = now - event.timeStamp;
    if (delta >= 0 && delta < 500) {
      this.lastHardwareLatencyMs = delta;
    }
    this.lastEventTime = now;

    const status = data[0] & 0xf0;
    const d1 = data[1] & 0x7f;
    const d2 = data.length > 2 ? data[2] & 0x7f : 0;

    if (status === 0x90) {
      if (d2 > 0) {
        this.triggerNoteOn(d1, d2, now, 'midi');
      } else {
        // Note On with velocity 0 is standard MIDI Note Off
        this.triggerNoteOff(d1, now, 'midi');
      }
    } else if (status === 0x80) {
      this.triggerNoteOff(d1, now, 'midi');
    } else if (status === 0xb0 && d1 === 64) {
      // Sustain Pedal (CC 64) — continuous 0..127 for half-pedal support
      this.triggerSustain(d2 >= 64, now, 'midi', 0, d2);
    }
  };

  public triggerNoteOn(
    note: number,
    velocity: number,
    timestamp = performance.now(),
    source: NoteSource = 'keyboard',
    audioDelaySec = 0
  ): void {
    if (note < 0 || note > 127) return;
    const vel = Math.max(1, Math.min(127, velocity | 0));
    this.keyVelocities[note] = vel;
    this.sustainedNotes[note] = 0;

    if (this.shouldForwardOutput(source)) {
      this.sendNoteOn(note, vel);
    }

    for (const listener of this.noteOnListeners) {
      listener(note, vel, timestamp, source, audioDelaySec);
    }
  }

  public triggerNoteOff(
    note: number,
    timestamp = performance.now(),
    source: NoteSource = 'keyboard',
    audioDelaySec = 0
  ): void {
    if (note < 0 || note > 127) return;
    this.keyVelocities[note] = 0;
    if (this.sustainPedal) {
      this.sustainedNotes[note] = 1;
    }

    if (this.shouldForwardOutput(source)) {
      this.sendNoteOff(note);
    }

    for (const listener of this.noteOffListeners) {
      listener(note, timestamp, source, audioDelaySec);
    }
  }

  public triggerSustain(
    pressed: boolean,
    timestamp = performance.now(),
    source: NoteSource = 'keyboard',
    audioDelaySec = 0,
    value = pressed ? 127 : 0
  ): void {
    const clampedValue = Math.max(0, Math.min(127, Math.round(value)));
    if (this.sustainPedal === pressed && this.sustainValue === clampedValue) return;
    this.sustainPedal = pressed;
    this.sustainValue = clampedValue;
    if (!pressed) {
      this.sustainedNotes.fill(0);
    }
    if (this.shouldForwardOutput(source)) {
      this.sendSustain(pressed, clampedValue);
    }
    for (const listener of this.sustainListeners) {
      listener(pressed, timestamp, source, audioDelaySec, clampedValue);
    }
  }

  public panic(): void {
    const now = performance.now();
    this.sustainPedal = false;
    this.sustainValue = 0;
    this.sustainedNotes.fill(0);
    this.sendAllNotesOff();
    for (let note = 0; note < 128; note++) {
      if (this.keyVelocities[note] > 0) {
        this.keyVelocities[note] = 0;
        for (const listener of this.noteOffListeners) {
          listener(note, now, 'midi');
        }
      }
    }
    for (const listener of this.sustainListeners) {
      listener(false, now, undefined, 0, 0);
    }
  }

  public onNoteOn(cb: NoteOnListener): () => void {
    this.noteOnListeners.add(cb);
    return () => this.noteOnListeners.delete(cb);
  }

  public onNoteOff(cb: NoteOffListener): () => void {
    this.noteOffListeners.add(cb);
    return () => this.noteOffListeners.delete(cb);
  }

  public onSustain(cb: SustainListener): () => void {
    this.sustainListeners.add(cb);
    return () => this.sustainListeners.delete(cb);
  }

  public onDeviceChange(cb: DeviceChangeListener): () => void {
    this.deviceListeners.add(cb);
    return () => this.deviceListeners.delete(cb);
  }

  public onOutputDeviceChange(cb: OutputDeviceChangeListener): () => void {
    this.outputDeviceListeners.add(cb);
    return () => this.outputDeviceListeners.delete(cb);
  }

  private notifyDevices(devices: MidiDeviceInfo[], supported: boolean, error?: string): void {
    for (const listener of this.deviceListeners) {
      listener(devices, supported, error);
    }
  }

  private notifyOutputs(outputs: MidiDeviceInfo[]): void {
    for (const listener of this.outputDeviceListeners) {
      listener(outputs);
    }
  }
}
