'use strict';
// The shared page's fire button (mac/Resources/web/attack.js status(), the page Windows shows too): a friend really away
// from the keyboard (the API's `afk`: no input on any of their computers, or asleep) can't be fired at, a fire back neither;
// the away they picked while at the keyboard still lets a fire back through, as the API decides (attackstate.ts reasonOf).
// The page runs in a vm with stand-ins for what it reaches for and isn't the point here.
//   node tests/attack-afk.selfcheck.js
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Callable, every property itself, '' as text: the DOM and the bridges.
const any = new Proxy(function () {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : any),
  apply: () => any,
  construct: () => any,
});
const S = { me: { id: 'me', status: 'online', attacks: true }, friends: [] };
const Social = new Proxy({ state: () => S }, { get: (o, k) => (k in o ? o[k] : any) });
const page = {
  console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 0,
  document: any, webkit: any, localStorage: any, navigator: any, location: any, performance: { now: () => 0 },
  matchMedia: () => ({ matches: false, addEventListener() {} }), getComputedStyle: () => any, addEventListener() {}, removeEventListener() {},
  t: (k) => k, Social, innerWidth: 1000, innerHeight: 800,
};
page.window = page;
vm.createContext(page);
const file = path.join(__dirname, '..', '..', 'mac', 'Resources', 'web', 'attack.js');
vm.runInContext(fs.readFileSync(file, 'utf8'), page, { filename: file });

let failed = 0;
const check = (ok, what) => {
  if (ok) console.log(`ok   ${what}`);
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
};
const revenge = Date.now() + 60_000;
const why = (presence, attack) => (page.window.Attack.status({ id: 'f1', name: 'friend', presence, attack }) || {}).why || null;

check(why('online', {}) === null, 'online and at the keyboard: fire');
check(why('idle', {}) === 'away', 'away picked: no fire');
check(why('idle', { revengeUntil: revenge }) === null, 'away picked, at the keyboard: a fire back goes');
check(why('idle', { afk: true }) === 'away', 'really away: no fire');
check(why('idle', { afk: true, revengeUntil: revenge }) === 'away', 'really away: no fire back either');
check(why('dnd', { afk: true, revengeUntil: revenge }) === 'dnd', 'do not disturb and really away: no fire back, named do not disturb');
check(why('offline', { afk: true, revengeUntil: revenge }) === null, 'looks offline (invisible): left to the API at the fire');
check(why('idle', { afk: false, revengeUntil: revenge }) === null, 'an older API, or back at the keyboard: as before');

console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
