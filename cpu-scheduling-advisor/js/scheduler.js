/**
 * scheduler.js
 * ------------------------------------------------------------------
 * Discrete-time CPU scheduling simulator.
 *
 * The simulator advances a clock one time unit ("tick") at a time and
 * plays the role of the OS dispatcher. Each scheduling algorithm is a
 * *policy* object that owns the ready queue(s) and answers three
 * questions for the dispatcher:
 *
 *   add(p, reason, t)          -> put a process into the ready queue
 *   pick(t)                    -> remove and return the next process to run
 *   shouldPreempt(run, t, s)   -> should the running process lose the CPU now?
 *
 * Keeping the dispatcher generic and the policy pluggable mirrors how
 * real kernels separate the *mechanism* (dispatching, context switching)
 * from the *policy* (which process to pick).
 *
 * Conventions used everywhere in this project:
 *   - Times are non-negative integers. Burst time >= 1.
 *   - Lower priority number = higher priority (as in Silberschatz).
 *   - A context switch happens whenever the dispatcher loads a process
 *     different from the one that ran last (the very first dispatch is
 *     free). Each switch costs `contextSwitch` time units of CPU time
 *     that do no useful work.
 *   - Ties are broken by arrival time, then by input order.
 *
 * Works in the browser (attaches to window.CSA) and in Node (module.exports),
 * so the same code is unit-tested in tests/run-tests.js.
 */
(function (root) {
  'use strict';

  /* ---------------------------------------------------------------
   * Small helpers
   * ------------------------------------------------------------- */

  /** Lexicographic comparison of two numeric key arrays. */
  function compareKeys(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] < b[i]) return -1;
      if (a[i] > b[i]) return 1;
    }
    return 0;
  }

  /** Time a process has spent waiting in the ready queue so far. */
  function waitedSoFar(p, t) {
    return t - p.arrival - p.executed;
  }

  /* ---------------------------------------------------------------
   * Policy builders
   * ------------------------------------------------------------- */

  /**
   * A ready list ordered by a key function. Used by FCFS, SJF, SRTF,
   * Priority (both kinds), Priority + Aging and HRRN.
   *
   * key(p, t) returns an array. Element 0 is the scheduling criterion;
   * the rest are tie-breakers. Preemption only looks at element 0, so a
   * process with an *equal* criterion never preempts the running one.
   */
  function keyedPolicy(key, preemptive) {
    const ready = [];
    const sorted = (t) => ready.slice().sort((a, b) => compareKeys(key(a, t), key(b, t)));
    return {
      add(p) { ready.push(p); },
      isEmpty() { return ready.length === 0; },
      pick(t) {
        const best = sorted(t)[0];
        ready.splice(ready.indexOf(best), 1);
        return best;
      },
      shouldPreempt(run, t) {
        if (!preemptive || ready.length === 0) return null;
        const runKey = key(run, t)[0];
        return ready.some((p) => key(p, t)[0] < runKey) ? 'preempt' : null;
      },
      snapshot(t) {
        return [{ label: 'Ready queue', pids: sorted(t).map((p) => p.pid) }];
      },
    };
  }

  /** Round Robin: a FIFO queue plus a time quantum. */
  function roundRobinPolicy(quantum) {
    const queue = [];
    return {
      add(p) { queue.push(p); },
      isEmpty() { return queue.length === 0; },
      pick() { return queue.shift(); },
      shouldPreempt(run, t, slice) { return slice >= quantum ? 'quantum' : null; },
      snapshot() { return [{ label: 'Ready queue', pids: queue.map((p) => p.pid) }]; },
    };
  }

  /**
   * Multilevel Feedback Queue with three levels:
   *   Q0: Round Robin, quantum q        (new processes enter here)
   *   Q1: Round Robin, quantum 2q
   *   Q2: FCFS (runs to completion unless a higher queue gets work)
   * A process that uses its full quantum is demoted one level.
   * A process preempted by a higher-level arrival keeps its level.
   * Higher levels always preempt lower ones.
   */
  function mlfqPolicy(quantum) {
    const quanta = [quantum, quantum * 2, Infinity];
    const queues = [[], [], []];
    const level = new Map();
    return {
      add(p, reason) {
        let lv = level.has(p.idx) ? level.get(p.idx) : 0;
        if (reason === 'arrive') lv = 0;
        if (reason === 'quantum') lv = Math.min(lv + 1, 2);
        level.set(p.idx, lv);
        queues[lv].push(p);
      },
      isEmpty() { return queues.every((q) => q.length === 0); },
      pick() { return queues.find((q) => q.length > 0).shift(); },
      shouldPreempt(run, t, slice) {
        const lv = level.get(run.idx);
        if (slice >= quanta[lv]) return 'quantum';
        for (let i = 0; i < lv; i++) if (queues[i].length) return 'preempt';
        return null;
      },
      levelOf(p) { return level.get(p.idx); },
      snapshot() {
        return queues.map((q, i) => ({
          label: i < 2 ? `Q${i} (RR, q=${quanta[i]})` : 'Q2 (FCFS)',
          pids: q.map((p) => p.pid),
        }));
      },
    };
  }

  /* ---------------------------------------------------------------
   * Algorithm catalogue
   * Each entry describes the algorithm (used by the advisor and the UI)
   * and knows how to build its policy.
   * ------------------------------------------------------------- */

  const ALGORITHMS = {
    FCFS: {
      name: 'First Come, First Served',
      short: 'FCFS',
      preemptive: false,
      needsBurst: false,
      starvation: false,
      complexity: 1,
      summary: 'Runs processes in arrival order until each finishes. Simple and fair in order, but one long job makes everyone behind it wait (convoy effect).',
      bestFor: 'Batch jobs of similar length; simplest possible dispatcher.',
      create: () => keyedPolicy((p) => [p.arrival, p.idx], false),
    },
    SJF: {
      name: 'Shortest Job First',
      short: 'SJF',
      preemptive: false,
      needsBurst: true,
      starvation: true,
      complexity: 2,
      summary: 'Picks the ready process with the smallest CPU burst and lets it finish. Provably minimises average waiting time among non-preemptive schedulers.',
      bestFor: 'Batch systems where job lengths are known or predictable.',
      create: () => keyedPolicy((p) => [p.burst, p.arrival, p.idx], false),
    },
    SRTF: {
      name: 'Shortest Remaining Time First',
      short: 'SRTF',
      preemptive: true,
      needsBurst: true,
      starvation: true,
      complexity: 4,
      summary: 'Preemptive SJF: a newly arrived process with less remaining time takes the CPU immediately. Gives the lowest average waiting time of all.',
      bestFor: 'Minimising average waiting/turnaround when burst times are known.',
      create: () => keyedPolicy((p) => [p.remaining, p.arrival, p.idx], true),
    },
    PRIORITY: {
      name: 'Priority (non-preemptive)',
      short: 'Priority-NP',
      preemptive: false,
      needsBurst: false,
      starvation: true,
      complexity: 2,
      summary: 'Runs the highest-priority ready process (lowest number) to completion. Low-priority processes can starve.',
      bestFor: 'Systems where some jobs are genuinely more important.',
      create: () => keyedPolicy((p) => [p.priority, p.arrival, p.idx], false),
    },
    PRIORITY_P: {
      name: 'Priority (preemptive)',
      short: 'Priority-P',
      preemptive: true,
      needsBurst: false,
      starvation: true,
      complexity: 3,
      summary: 'A higher-priority arrival immediately preempts the running process. Best service for important work; worst starvation risk for the rest.',
      bestFor: 'Soft real-time or critical tasks that must run first.',
      create: () => keyedPolicy((p) => [p.priority, p.arrival, p.idx], true),
    },
    PRIORITY_AGING: {
      name: 'Priority + Aging',
      short: 'Priority+Aging',
      preemptive: true,
      needsBurst: false,
      starvation: false,
      complexity: 4,
      summary: 'Preemptive priority where a waiting process gains one priority level for every aging interval it waits. Aging is the classic cure for starvation.',
      bestFor: 'Priority-driven systems that must still guarantee progress for everyone.',
      create: (o) => keyedPolicy(
        (p, t) => [p.priority - Math.floor(waitedSoFar(p, t) / o.agingInterval), p.arrival, p.idx],
        true,
      ),
    },
    RR: {
      name: 'Round Robin',
      short: 'RR',
      preemptive: true,
      needsBurst: false,
      starvation: false,
      complexity: 3,
      summary: 'Each process runs for at most one time quantum, then goes to the back of the queue. Gives every process a fast first response.',
      bestFor: 'Interactive, time-sharing systems.',
      create: (o) => roundRobinPolicy(o.quantum),
    },
    HRRN: {
      name: 'Highest Response Ratio Next',
      short: 'HRRN',
      preemptive: false,
      needsBurst: true,
      starvation: false,
      complexity: 3,
      summary: 'Picks the process with the highest (waiting + burst) / burst. Favours short jobs, but long jobs gain ratio while they wait, so nobody starves.',
      bestFor: 'Batch systems that want SJF-like speed without starvation.',
      create: () => keyedPolicy(
        (p, t) => [-((waitedSoFar(p, t) + p.burst) / p.burst), p.arrival, p.idx],
        false,
      ),
    },
    MLFQ: {
      name: 'Multilevel Feedback Queue',
      short: 'MLFQ',
      preemptive: true,
      needsBurst: false,
      starvation: true,
      complexity: 5,
      summary: 'Three queues (RR q, RR 2q, FCFS). CPU-hungry processes sink to lower queues; short and interactive ones stay on top. Learns job behaviour without knowing burst times.',
      bestFor: 'General-purpose OSes with a mix of interactive and CPU-bound work.',
      create: (o) => mlfqPolicy(o.quantum),
    },
  };

  const ALGORITHM_IDS = Object.keys(ALGORITHMS);

  const DEFAULT_OPTIONS = { quantum: 2, contextSwitch: 0, agingInterval: 5 };

  /* ---------------------------------------------------------------
   * The dispatcher (simulation loop)
   * ------------------------------------------------------------- */

  /**
   * Simulate one algorithm on a workload.
   *
   * @param {Array<{pid:string, arrival:number, burst:number, priority?:number}>} input
   * @param {string} algoId  key of ALGORITHMS
   * @param {object} options { quantum, contextSwitch, agingInterval }
   * @returns {{ algoId, processes, ticks, gantt, contextSwitches, options }}
   *   processes: per-process record with firstRun and finish times
   *   ticks:     one entry per time unit: what the CPU did and the ready queue(s)
   *   gantt:     ticks merged into segments { label, start, end, kind, level }
   */
  function simulate(input, algoId, options) {
    const o = Object.assign({}, DEFAULT_OPTIONS, options || {});
    const def = ALGORITHMS[algoId];
    if (!def) throw new Error(`Unknown algorithm: ${algoId}`);
    const policy = def.create(o);

    const procs = input.map((p, idx) => ({
      pid: String(p.pid),
      idx,
      arrival: Number(p.arrival),
      burst: Number(p.burst),
      priority: Number(p.priority) || 0,
      remaining: Number(p.burst),
      executed: 0,
      firstRun: null,
      finish: null,
    }));
    const byArrival = procs.slice().sort((a, b) => a.arrival - b.arrival || a.idx - b.idx);

    const ticks = [];
    let t = 0;
    let nextArrival = 0;
    let done = 0;
    let running = null;
    let slice = 0;          // time used in the current quantum
    let lastIdx = null;     // process that ran most recently
    let contextSwitches = 0;

    // Safety net against an infinite loop if something is ever wrong.
    const totalWork = procs.reduce((s, p) => s + p.burst, 0);
    const lastArrival = byArrival.length ? byArrival[byArrival.length - 1].arrival : 0;
    const limit = lastArrival + totalWork * (1 + o.contextSwitch) + 10;

    /** Move every process that has arrived by time t into the ready queue. */
    const admit = () => {
      while (nextArrival < byArrival.length && byArrival[nextArrival].arrival <= t) {
        policy.add(byArrival[nextArrival++], 'arrive', t);
      }
    };

    const record = (cpu, extra) => {
      ticks.push(Object.assign({ t, cpu, queues: policy.snapshot(t) }, extra || {}));
    };

    while (done < procs.length) {
      if (t > limit) throw new Error('Simulation did not terminate');

      admit();

      // 1. Preemption check (quantum expiry or a better process arrived).
      if (running) {
        const reason = policy.shouldPreempt(running, t, slice);
        if (reason) {
          policy.add(running, reason, t);
          running = null;
        }
      }

      // 2. Dispatch if the CPU is free.
      if (!running) {
        if (policy.isEmpty()) {
          record('IDLE');
          t++;
          continue;
        }
        const next = policy.pick(t);
        if (lastIdx !== null && next.idx !== lastIdx) {
          contextSwitches++;
          // Context switch overhead: CPU saves/loads state, no useful work.
          for (let k = 0; k < o.contextSwitch; k++) {
            record('CS', { to: next.pid });
            t++;
            admit();
          }
        }
        running = next;
        slice = 0;
        if (running.firstRun === null) running.firstRun = t;
      }

      // 3. Execute the running process for one time unit.
      record(running.pid, {
        idx: running.idx,
        level: policy.levelOf ? policy.levelOf(running) : undefined,
      });
      running.remaining--;
      running.executed++;
      slice++;
      lastIdx = running.idx;
      t++;

      if (running.remaining === 0) {
        running.finish = t;
        done++;
        running = null;
      }
    }

    return {
      algoId,
      options: o,
      processes: procs,
      ticks,
      gantt: buildGantt(ticks),
      contextSwitches,
    };
  }

  /** Merge consecutive identical ticks into Gantt chart segments. */
  function buildGantt(ticks) {
    const segs = [];
    for (const tk of ticks) {
      const kind = tk.cpu === 'IDLE' ? 'idle' : tk.cpu === 'CS' ? 'cs' : 'run';
      const last = segs[segs.length - 1];
      if (last && last.kind === kind && last.label === tk.cpu && last.level === tk.level && last.to === tk.to) {
        last.end = tk.t + 1;
      } else {
        segs.push({ label: tk.cpu, kind, idx: tk.idx, level: tk.level, to: tk.to, start: tk.t, end: tk.t + 1 });
      }
    }
    return segs;
  }

  /* ---------------------------------------------------------------
   * Metrics
   * ------------------------------------------------------------- */

  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const stdDev = (xs) => {
    const m = mean(xs);
    return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
  };

  /**
   * Standard scheduling metrics.
   *   Completion time  CT
   *   Turnaround time  TAT = CT - arrival
   *   Waiting time     WT  = TAT - burst
   *   Response time    RT  = first time on CPU - arrival
   *   Normalised TAT   NTAT = TAT / burst   (how many times longer than ideal)
   */
  function computeMetrics(sim) {
    const rows = sim.processes.map((p) => {
      const tat = p.finish - p.arrival;
      return {
        pid: p.pid,
        idx: p.idx,
        arrival: p.arrival,
        burst: p.burst,
        priority: p.priority,
        start: p.firstRun,
        completion: p.finish,
        turnaround: tat,
        waiting: tat - p.burst,
        response: p.firstRun - p.arrival,
        normTurnaround: tat / p.burst,
      };
    });

    const wts = rows.map((r) => r.waiting);
    const firstArrival = Math.min(...rows.map((r) => r.arrival));
    const lastFinish = Math.max(...rows.map((r) => r.completion));
    const span = lastFinish - firstArrival;
    const busy = rows.reduce((s, r) => s + r.burst, 0);
    const csTime = sim.ticks.filter((tk) => tk.cpu === 'CS').length;

    // Priority-weighted waiting time: high-priority processes count more.
    const maxPrio = Math.max(...rows.map((r) => r.priority));
    const weights = rows.map((r) => maxPrio - r.priority + 1);
    const wSum = weights.reduce((a, b) => a + b, 0);
    const prioWeightedWT = rows.reduce((s, r, i) => s + r.waiting * weights[i], 0) / wSum;

    return {
      rows,
      avgWT: mean(wts),
      avgTAT: mean(rows.map((r) => r.turnaround)),
      avgRT: mean(rows.map((r) => r.response)),
      maxWT: Math.max(...wts),
      stdWT: stdDev(wts),
      avgNTAT: mean(rows.map((r) => r.normTurnaround)),
      maxNTAT: Math.max(...rows.map((r) => r.normTurnaround)),
      prioWeightedWT,
      contextSwitches: sim.contextSwitches,
      csTime,
      makespan: lastFinish,
      span,
      cpuUtil: span > 0 ? busy / span : 1,
      throughput: span > 0 ? rows.length / span : 0,
      idleTime: span - busy - csTime,
    };
  }

  /* ---------------------------------------------------------------
   * Input validation (shared by UI and tests)
   * ------------------------------------------------------------- */

  function validateWorkload(procs) {
    const errors = [];
    if (!procs.length) errors.push('Add at least one process.');
    const seen = new Set();
    procs.forEach((p, i) => {
      const row = `Row ${i + 1}`;
      const pid = String(p.pid || '').trim();
      if (!pid) errors.push(`${row}: give the process an ID.`);
      else if (seen.has(pid)) errors.push(`${row}: process ID "${pid}" is used twice. IDs must be unique.`);
      seen.add(pid);
      const isInt = (v) => Number.isInteger(Number(v)) && String(v).trim() !== '';
      if (!isInt(p.arrival) || Number(p.arrival) < 0) errors.push(`${row}: arrival time must be a whole number, 0 or more.`);
      if (!isInt(p.burst) || Number(p.burst) < 1) errors.push(`${row}: burst time must be a whole number, 1 or more.`);
      if (!isInt(p.priority) || Number(p.priority) < 0) errors.push(`${row}: priority must be a whole number, 0 or more.`);
    });
    return errors;
  }

  const api = {
    ALGORITHMS,
    ALGORITHM_IDS,
    DEFAULT_OPTIONS,
    simulate,
    computeMetrics,
    validateWorkload,
    mean,
    stdDev,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CSA = Object.assign(root.CSA || {}, api);
})(typeof window !== 'undefined' ? window : globalThis);
