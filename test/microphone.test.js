import assert from 'node:assert/strict';
import test from 'node:test';
import {
  audioConstraints,
  buildAudioInputOptions,
  classifyMicFrame,
  microphoneErrorMessage,
} from '../src/microphone.js';
import { analyzePitch } from '../src/pitch.js';

test('a detectable but quiet voice reduces coverage rather than counting as a missed phrase', () => {
  const rate = 12000;
  const quiet = Float32Array.from({ length: 768 }, (_, i) => 0.0037 * Math.sin(2 * Math.PI * 220 * i / rate));
  const enoughLevel = quiet.map((sample) => sample * 4);
  const roomSilence = new Float32Array(quiet.length);
  assert.equal(classifyMicFrame(analyzePitch(quiet, rate)), 'uncertain');
  assert.equal(classifyMicFrame(analyzePitch(enoughLevel, rate)), 'voiced');
  assert.equal(classifyMicFrame(analyzePitch(roomSilence, rate)), 'silent');
  assert.equal(classifyMicFrame({ ...analyzePitch(roomSilence, rate), muted: true }), 'uncertain');
});

test('buildAudioInputOptions normalizes audio input devices for the dropdown', () => {
  assert.deepEqual(buildAudioInputOptions([]), [{ value: '', label: 'Default input' }]);
  assert.deepEqual(
    buildAudioInputOptions([{ kind: 'audioinput', deviceId: '', label: '' }]),
    [{ value: '', label: 'Default input' }],
  );

  assert.deepEqual(
    buildAudioInputOptions([
      { kind: 'audiooutput', deviceId: 'out-1', label: 'Speakers' },
      { kind: 'videoinput', deviceId: 'cam-1', label: 'Webcam' },
      { kind: 'audioinput', deviceId: 'default', label: 'Default - Built-in Mic' },
      { kind: 'audioinput', deviceId: 'usb-1', label: 'USB Condenser' },
      { kind: 'audioinput', deviceId: 'usb-1', label: 'Duplicate USB Condenser' },
      { kind: 'audioinput', deviceId: 'line-1', label: '' },
    ]),
    [
      { value: '', label: 'Default - Built-in Mic' },
      { value: 'usb-1', label: 'USB Condenser' },
      { value: 'line-1', label: 'Microphone 1' },
    ],
  );

  assert.deepEqual(
    buildAudioInputOptions([
      { kind: 'audioinput', deviceId: 'hw-1', label: 'Internal Mic' },
    ]),
    [
      { value: '', label: 'Default input' },
      { value: 'hw-1', label: 'Internal Mic' },
    ],
  );
});

test('audioConstraints sets an exact deviceId only when a specific input is chosen', () => {
  assert.deepEqual(audioConstraints(''), {
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  });
  assert.deepEqual(audioConstraints('usb-1'), {
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    deviceId: { exact: 'usb-1' },
  });
});

test('microphoneErrorMessage distinguishes permission, missing, and unavailable selected inputs', () => {
  assert.match(microphoneErrorMessage({ name: 'NotAllowedError' }, 'usb-1'), /permission was denied/i);
  assert.match(microphoneErrorMessage({ name: 'OverconstrainedError' }, 'usb-1'), /selected audio input is unavailable/i);
  assert.match(microphoneErrorMessage({ name: 'NotFoundError' }, 'usb-1'), /selected audio input is unavailable/i);
  assert.match(microphoneErrorMessage({ name: 'NotFoundError' }, ''), /No microphone was found/i);
  assert.equal(microphoneErrorMessage(new Error('Hardware busy'), ''), 'Hardware busy');
});
