/**
 * Unit tests for the scheduling engine and advisor.
 * Run with:  node tests/run-tests.js
 *
 * Expected values come from standard textbook examples:
 *   - Silberschatz, Galvin, Gagne: Operating System Concepts (ch. 5)
 *   - William Stallings: Operating Systems: Internals and Design Principles (ch. 9)
 */
'use strict';

const path = require('path');
const S = require(path.join(__dirname, '..', 'js', 'scheduler.js'));
const A = require(path.join(__dirname, '..', 'js', 'advisor.js'));

let passed = 0;
let failed = 0;

function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`}`);
}

const approx = (x) => Math.round(x * 1000) / 1000;
const run = (procs, algo, opts) => S.computeMetrics(S.simulate(procs, algo, opts));
const finishTimes = (procs, algo, opts) => run(procs, algo, opts).rows.map((r) => r.completion);
const waits = (procs, algo, opts) => run(procs, algo, opts).rows.map((r) => r.waiting);

/* ---------- Silberschatz examples ---------- */

const sil1 = [
  { pid: 'P1', arrival: 0, burst: 24, priority: 0 },
  { pid: 'P2', arrival: 0, burst: 3, priority: 0 },
  { pid: 'P3', arrival: 0, burst: 3, priority: 0 },
];
check('FCFS (Silberschatz): waiting times 0, 24, 27', waits(sil1, 'FCFS'), [0, 24, 27]);
check('FCFS (Silberschatz): average waiting time 17', run(sil1, 'FCFS').avgWT, 17);
check('RR q=4 (Silberschatz): average waiting time 5.667', approx(run(sil1, 'RR', { quantum: 4 }).avgWT), 5.667);

const silSJF = [
  { pid: 'P1', arrival: 0, burst: 6, priority: 0 },
  { pid: 'P2', arrival: 0, burst: 8, priority: 0 },
  { pid: 'P3', arrival: 0, burst: 7, priority: 0 },
  { pid: 'P4', arrival: 0, burst: 3, priority: 0 },
];
check('SJF (Silberschatz): average waiting time 7', run(silSJF, 'SJF').avgWT, 7);

const silSRTF = [
  { pid: 'P1', arrival: 0, burst: 8, priority: 0 },
  { pid: 'P2', arrival: 1, burst: 4, priority: 0 },
  { pid: 'P3', arrival: 2, burst: 9, priority: 0 },
  { pid: 'P4', arrival: 3, burst: 5, priority: 0 },
];
check('SRTF (Silberschatz): average waiting time 6.5', run(silSRTF, 'SRTF').avgWT, 6.5);

const silPrio = [
  { pid: 'P1', arrival: 0, burst: 10, priority: 3 },
  { pid: 'P2', arrival: 0, burst: 1, priority: 1 },
  { pid: 'P3', arrival: 0, burst: 2, priority: 4 },
  { pid: 'P4', arrival: 0, burst: 1, priority: 5 },
  { pid: 'P5', arrival: 0, burst: 5, priority: 2 },
];
check('Priority NP (Silberschatz): average waiting time 8.2', approx(run(silPrio, 'PRIORITY').avgWT), 8.2);

/* ---------- Stallings examples (finish times of A..E) ---------- */

const stal = [
  { pid: 'A', arrival: 0, burst: 3, priority: 0 },
  { pid: 'B', arrival: 2, burst: 6, priority: 0 },
  { pid: 'C', arrival: 4, burst: 4, priority: 0 },
  { pid: 'D', arrival: 6, burst: 5, priority: 0 },
  { pid: 'E', arrival: 8, burst: 2, priority: 0 },
];
check('FCFS (Stallings): finish 3 9 13 18 20', finishTimes(stal, 'FCFS'), [3, 9, 13, 18, 20]);
check('SJF/SPN (Stallings): finish 3 9 15 20 11', finishTimes(stal, 'SJF'), [3, 9, 15, 20, 11]);
check('SRTF (Stallings): finish 3 15 8 20 10', finishTimes(stal, 'SRTF'), [3, 15, 8, 20, 10]);
check('HRRN (Stallings): finish 3 9 13 20 15', finishTimes(stal, 'HRRN'), [3, 9, 13, 20, 15]);
check('RR q=4 (Stallings): finish 3 17 11 20 19', finishTimes(stal, 'RR', { quantum: 4 }), [3, 17, 11, 20, 19]);

/* ---------- Context switch overhead ---------- */

check('FCFS with 1-unit context switch: waits 0, 25, 29', waits(sil1, 'FCFS', { contextSwitch: 1 }), [0, 25, 29]);
check('FCFS with 1-unit context switch: 2 switches', run(sil1, 'FCFS', { contextSwitch: 1 }).contextSwitches, 2);
check('RR q=4, no switch when the same process continues alone',
  S.simulate([{ pid: 'X', arrival: 0, burst: 10, priority: 0 }], 'RR', { quantum: 2, contextSwitch: 1 }).contextSwitches, 0);

/* ---------- Starvation and aging ---------- */

// A low-priority process keeps getting overtaken by a stream of high-priority arrivals.
const starve = [{ pid: 'Low', arrival: 0, burst: 4, priority: 3 }];
for (let i = 0; i < 8; i++) starve.push({ pid: `H${i}`, arrival: i * 3, burst: 3, priority: 1 });
const lowWaitPrio = run(starve, 'PRIORITY_P').rows[0].waiting;
const lowWaitAging = run(starve, 'PRIORITY_AGING', { agingInterval: 4 }).rows[0].waiting;
check('Preemptive priority starves the low-priority process (waits 24)', lowWaitPrio, 24);
check('Aging lets the low-priority process finish much sooner', lowWaitAging < lowWaitPrio, true);

/* ---------- MLFQ demotion ---------- */

const mlfq = S.simulate([
  { pid: 'Long', arrival: 0, burst: 10, priority: 0 },
  { pid: 'Short', arrival: 1, burst: 1, priority: 0 },
], 'MLFQ', { quantum: 2 });
check('MLFQ: short job arriving later is served from Q0 at t=2', S.computeMetrics(mlfq).rows[1].start, 2);
check('MLFQ: long job ends in the lowest queue (Q2)', mlfq.gantt.filter((g) => g.label === 'Long').pop().level, 2);

/* ---------- Invariants on random workloads, all algorithms ---------- */

function rand(n, seed) {
  let s = seed;
  const r = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  return Array.from({ length: n }, (_, i) => ({
    pid: `P${i + 1}`,
    arrival: Math.floor(r() * 15),
    burst: 1 + Math.floor(r() * 12),
    priority: Math.floor(r() * 5),
  }));
}

let invariantFailures = 0;
for (let seed = 1; seed <= 60; seed++) {
  const procs = rand(2 + (seed % 9), seed);
  for (const algo of S.ALGORITHM_IDS) {
    for (const cs of [0, 1]) {
      const sim = S.simulate(procs, algo, { quantum: 1 + (seed % 4), contextSwitch: cs, agingInterval: 3 });
      // Every process gets exactly its burst of CPU time, never before it arrives.
      for (const p of sim.processes) {
        const ran = sim.ticks.filter((tk) => tk.idx === p.idx && tk.cpu === p.pid);
        const ok = ran.length === p.burst && ran.every((tk) => tk.t >= p.arrival) && p.finish === ran[ran.length - 1].t + 1;
        if (!ok) invariantFailures++;
      }
      // One tick per time unit, no gaps or overlaps.
      if (!sim.ticks.every((tk, i) => tk.t === i)) invariantFailures++;
    }
  }
}
check('Invariants hold for 60 random workloads x 9 algorithms x 2 switch costs', invariantFailures, 0);

/* ---------- Advisor ---------- */

const adv = A.advise(silSJF, { goal: 'batch', quantum: 4, contextSwitch: 0, agingInterval: 5, burstKnown: true });
check('Advisor (batch, known bursts) picks a shortest-job algorithm', ['SJF', 'SRTF'].includes(adv.best.id), true);

const advInteractive = A.advise(sil1, { goal: 'interactive', quantum: 4, contextSwitch: 0, agingInterval: 5, burstKnown: false });
check('Advisor (interactive) picks a time-slicing algorithm', ['RR', 'MLFQ'].includes(advInteractive.best.id), true);

check('Suggested quantum is the 80th percentile burst', A.analyzeWorkload(stal).suggestedQuantum, 5);
check('Convoy effect detected for Silberschatz FCFS example', A.analyzeWorkload(sil1).convoy !== null, true);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
