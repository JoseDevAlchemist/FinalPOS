import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// A fake Web Serial: writes resolve only when the test says so, like a slow
// 2400-baud device, and the disconnect event can be fired by hand.
const writes = [];
let finishWrite = () => {};
const serialListeners = {};
class FakePort {
  opened = null;
  closed = false;
  constructor(info) { this.info = info; }
  async open(options) { this.opened = options; this.closed = false; }
  async close() { this.closed = true; }
  getInfo() { return this.info; }
  get writable() {
    return { getWriter: () => ({
      write: (bytes) => { writes.push(Array.from(bytes)); return new Promise((resolve) => { finishWrite = resolve; }); },
      releaseLock() {},
    }) };
  }
}
const comPort = new FakePort({});
const usbPort = new FakePort({ usbVendorId: 0x0416, usbProductId: 0x5011 });
const serial = {
  addEventListener(name, listener) { serialListeners[name] = listener; },
  async requestPort() { return comPort; },
  async getPorts() { return [usbPort, comPort]; },
};

const source = await readFile(new URL('../../lib/customer-display-led8.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const led8 = {};
vm.runInNewContext(compiled, {
  exports: led8, require: () => ({}), setTimeout, clearTimeout, DOMException,
  window: { isSecureContext: true }, navigator: { serial },
});

const bytes = (value) => Array.from(value);
const ascii = (text) => Array.from(text, (character) => character.charCodeAt(0));
const tick = () => new Promise((resolve) => setImmediate(resolve));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('initialise is ESC @', () => {
  assert.deepEqual(bytes(led8.led8InitBytes()), [0x1b, 0x40]);
});

test('clear is CLR', () => {
  assert.deepEqual(bytes(led8.led8ClearBytes()), [0x0c]);
});

test('show 7100 is ESC Q A "7100" CR', () => {
  assert.deepEqual(bytes(led8.led8NumberBytes(7100)), [0x1b, 0x51, 0x41, 0x37, 0x31, 0x30, 0x30, 0x0d]);
});

test('show 20950 is ESC Q A "20950" CR', () => {
  assert.deepEqual(bytes(led8.led8NumberBytes(20950)), [0x1b, 0x51, 0x41, 0x32, 0x30, 0x39, 0x35, 0x30, 0x0d]);
});

test('each lamp is ESC s n', () => {
  assert.deepEqual(bytes(led8.led8LampBytes('off')), [0x1b, 0x73, 0x30]);
  assert.deepEqual(bytes(led8.led8LampBytes('price')), [0x1b, 0x73, 0x31]);
  assert.deepEqual(bytes(led8.led8LampBytes('total')), [0x1b, 0x73, 0x32]);
  assert.deepEqual(bytes(led8.led8LampBytes('received')), [0x1b, 0x73, 0x33]);
  assert.deepEqual(bytes(led8.led8LampBytes('change')), [0x1b, 0x73, 0x34]);
});

test('over 99,999,999 shows 99999999', () => {
  const capped = [0x1b, 0x51, 0x41, ...ascii('99999999'), 0x0d];
  assert.deepEqual(bytes(led8.led8NumberBytes(100_000_000)), capped);
  assert.deepEqual(bytes(led8.led8NumberBytes(123_456_789)), capped);
  assert.deepEqual(bytes(led8.led8NumberBytes(99_999_999)), capped, 'the limit itself still fits');
});

test('zero, negative and invalid amounts show 0; fractions drop to whole shillings', () => {
  for (const value of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(bytes(led8.led8NumberBytes(value)), [0x1b, 0x51, 0x41, 0x30, 0x0d]);
  }
  assert.equal(led8.led8Digits(7100.9), '7100');
});

test('a frame is the number, then its lamp', () => {
  assert.deepEqual(bytes(led8.led8FrameBytes(7100, 'total')),
    [0x1b, 0x51, 0x41, ...ascii('7100'), 0x0d, 0x1b, 0x73, 0x32]);
});

test('connection: 8N1 at the chosen baud, one write in flight, latest frame wins, disconnect and silent reconnect', async () => {
  led8.setLed8Base(500, 'total');
  assert.equal(writes.length, 0, 'nothing is written before a port is open');

  const info = await led8.connectLed8(2400);
  assert.deepEqual({ ...comPort.opened }, { baudRate: 2400, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
  assert.deepEqual({ ...info }, {}, 'a motherboard COM port has no USB ids');
  assert.equal(led8.getLed8State().status, 'connected');
  assert.deepEqual(writes[0], [0x1b, 0x40, 0x0c, ...bytes(led8.led8FrameBytes(500, 'total'))],
    'initialise, clear, then the amount already due');

  led8.setLed8Base(600, 'total');
  led8.setLed8Base(700, 'received');
  assert.equal(writes.length, 1, 'writes never overlap');
  finishWrite(); await tick();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], bytes(led8.led8FrameBytes(700, 'received')), 'the superseded 600 was dropped');
  finishWrite(); await tick();

  led8.flashLed8(1200, 'price', 20);
  await tick();
  assert.deepEqual(writes[2], bytes(led8.led8FrameBytes(1200, 'price')));
  led8.setLed8Base(1900, 'total');
  finishWrite(); await tick();
  assert.equal(writes.length, 3, 'a base change waits for the flash to end');
  await sleep(40);
  assert.deepEqual(writes[3], bytes(led8.led8FrameBytes(1900, 'total')), 'then the newest base returns');
  finishWrite(); await tick();

  serialListeners.disconnect({ target: comPort });
  assert.equal(led8.getLed8State().status, 'disconnected');
  assert.equal(comPort.closed, true);
  led8.setLed8Base(0, 'off');
  await tick();
  assert.equal(writes.length, 4, 'an unplugged display never blocks or writes');

  assert.equal(await led8.reconnectLed8(9600, {}), true, 'reopens the one granted port without USB ids');
  assert.equal(comPort.opened.baudRate, 9600);
  assert.deepEqual(writes[4], [0x1b, 0x40, 0x0c, ...bytes(led8.led8FrameBytes(0, 'off'))]);
  finishWrite(); await tick();
  await led8.disconnectLed8();
  assert.equal(await led8.reconnectLed8(2400, { usbVendorId: 1, usbProductId: 1 }), false, 'no matching granted port: no prompt, no open');
});
