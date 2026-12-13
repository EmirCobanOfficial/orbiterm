'use strict';
// cloud.js's away from the keyboard: the live line asks to be kept alive by what it says (`hb=1`), says at once whether its
// user is at the keyboard and again every 25 s, reads 5 minutes without input as away, and holds away from a sleep until
// input comes after the wake (a wake at night with nobody there, or the network coming back, keeps it). The API, the
// socket and the clock are stand-ins; the 5 s look is run by hand.
//   node tests/afk.selfcheck.js
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The clock: Date.now moved by hand, and the cloud's 5 s intervals kept to be run by hand (the others never run).
let clock = Date.now();
Date.now = () => clock;
const every5s = [];
const realSetInterval = global.setInterval;
global.setInterval = (f, ms, ...rest) => {
  if (ms === 5_000) every5s.push(f);
  return { unref() {}, ref() {}, [Symbol.toPrimitive]: () => 0 };
};
global.clearInterval = () => {};
const look = () => every5s.forEach((f) => f());

// The live socket: what it was opened at and what was sent on it.
const sockets = [];
class FakeSocket {
  static OPEN = 1;
  constructor(url) {
    this.url = new URL(url);
    this.readyState = 0;
    this.sent = [];
    sockets.push(this);
  }
  send(d) {
    this.sent.push(JSON.parse(d));
  }
  close() {
    this.readyState = 3;
  }
}
global.WebSocket = FakeSocket;

// The API: signed in as a name, and a ticket for each socket.
let tickets = 0;
const fakeFetch = async (url) => {
  const p = new URL(url).pathname;
  const body = p === '/v1/heartbeat' ? { hackerName: 'tester', tag: 1, online: 1 } : p === '/v1/live/ticket' ? { ticket: `t${++tickets}` } : {};
  return new Response(JSON.stringify(body), { status: 200 });
};

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-selfcheck-'));
fs.writeFileSync(path.join(dataDir, 'device-token-api.test'), 'token');
let idle = 10;
const { createCloud } = require('../src/cloud');
const cloud = createCloud({ dataDir, apiBase: 'http://api.test/', fetch: fakeFetch, idleSeconds: () => idle, isOnline: () => true });

let failed = 0;
const check = (ok, what) => {
  if (ok) console.log(`ok   ${what}`);
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
};
const until = async (f) => {
  for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
  return f();
};
// The newest socket, opened.
const opened = async (n) => {
  await until(() => sockets.length === n);
  const s = sockets[n - 1];
  s.readyState = 1;
  s.onopen();
  return s;
};
const last = (s) => s.sent[s.sent.length - 1];
const said = (s, afk, why) => {
  const m = last(s);
  return !!m && m.type === 'afk' && m.afk === afk && m.why === why;
};

(async () => {
  try {
    cloud.start();
    let s = await opened(1);
    check(s.url.searchParams.get('hb') === '1', 'the line asks to be kept alive by what it says');
    check(s.sent.length === 1 && said(s, false, 'input') && last(s).idle === 10, 'it says at once, measured then: at the keyboard');

    idle = 299;
    look();
    check(s.sent.length === 1, 'under 5 minutes without input: nothing new to say');
    idle = 301;
    look();
    check(said(s, true, 'idle'), 'past 5 minutes: away');
    clock += 26_000;
    idle = 327;
    look();
    check(s.sent.length === 3 && said(s, true, 'idle'), 'said again after 25 s, which keeps the line alive');
    idle = 1;
    look();
    check(said(s, false, 'input'), 'input: back');

    // Asleep: away at once; the wake opens a fresh line, still away while no input came after it.
    cloud.sleeping();
    check(said(s, true, 'sleep'), 'going to sleep: away at once');
    cloud.woke();
    s = await opened(2);
    check(said(s, true, 'sleep'), 'the line after the wake: away, measured then');
    clock += 10_000;
    idle = 11; // the idle time not counting the sleep: nobody since
    look();
    check(said(s, true, 'sleep') && s.sent.length === 1, 'no input since the wake: still away');
    clock += 5_000;
    idle = 1;
    look();
    check(said(s, false, 'input'), 'input after the wake: back');

    // A wake with nobody there (the network coming back, no resume): away all along, even if the idle time reads little.
    cloud.sleeping();
    cloud.kick();
    s = await opened(3);
    check(said(s, true, 'sleep'), 'a wake at night: away');
    clock += 30_000;
    idle = 0;
    look();
    check(said(s, true, 'sleep'), 'without the wake for its user, even a small idle time keeps it away');
  } catch (e) {
    failed++;
    console.log(`FAIL ${e && e.stack}`);
  }
  cloud.stop();
  fs.rmSync(dataDir, { recursive: true, force: true });
  global.setInterval = realSetInterval;
  console.log(failed ? `${failed} failed` : 'all ok');
  process.exit(failed ? 1 : 0);
})();
