/**
 * advisor.js
 * ------------------------------------------------------------------
 * The "advisor" layer. It:
 *   1. profiles the workload (burst variability, arrivals, priorities,
 *      convoy effect, a suggested time quantum),
 *   2. simulates every algorithm in scheduler.js on that workload,
 *   3. scores each algorithm against the user's goal using weighted,
 *      min-max normalised metrics,
 *   4. applies practical penalties (burst times unknown, starvation),
 *   5. explains the recommendation in plain language,
 *   6. studies how the Round Robin time quantum changes the result.
 */
(function (root) {
  'use strict';

  const S = typeof require !== 'undefined' && typeof module !== 'undefined'
    ? require('./scheduler.js')
    : root.CSA;

  /* ---------------------------------------------------------------
   * Metrics the advisor can weigh. All are "lower is better".
   * ------------------------------------------------------------- */
  const METRICS = {
    avgWT: { label: 'average waiting time' },
    avgTAT: { label: 'average turnaround time' },
    avgRT: { label: 'average response time' },
    maxWT: { label: 'worst-case waiting time' },
    stdWT: { label: 'spread of waiting times' },
    maxNTAT: { label: 'worst-case slowdown (turnaround ÷ burst)' },
    prioWeightedWT: { label: 'priority-weighted waiting time' },
    contextSwitches: { label: 'number of context switches' },
  };

  /* ---------------------------------------------------------------
   * Goals: what kind of system is the user designing for?
   * Weights in each goal add up to 1.
   * ------------------------------------------------------------- */
  const GOALS = {
    balanced: {
      label: 'Balanced (general-purpose OS)',
      description: 'A desktop-style mix: keep waiting, turnaround and response all reasonable.',
      weights: { avgWT: 0.25, avgTAT: 0.2, avgRT: 0.2, maxWT: 0.15, stdWT: 0.1, contextSwitches: 0.1 },
    },
    interactive: {
      label: 'Interactive / time-sharing',
      description: 'Users are waiting at a screen: every process should get the CPU quickly.',
      weights: { avgRT: 0.5, maxWT: 0.15, avgTAT: 0.15, stdWT: 0.1, contextSwitches: 0.1 },
    },
    batch: {
      label: 'Batch processing (throughput)',
      description: 'Jobs run unattended: finish them as soon as possible on average, with little overhead.',
      weights: { avgTAT: 0.45, avgWT: 0.35, contextSwitches: 0.2 },
    },
    priority: {
      label: 'Priority-critical tasks',
      description: 'Some processes matter more: serve high-priority work first.',
      weights: { prioWeightedWT: 0.6, avgWT: 0.15, maxWT: 0.1, contextSwitches: 0.15 },
    },
    fairness: {
      label: 'Fairness (no process left behind)',
      description: 'Nobody should wait far longer than the rest, relative to their size.',
      weights: { maxNTAT: 0.3, stdWT: 0.25, maxWT: 0.25, avgWT: 0.1, contextSwitches: 0.1 },
    },
  };

  const PENALTY_PER_STARVED = 6;
  const PENALTY_STARVATION_CAP = 15;

  /* ---------------------------------------------------------------
   * Helpers
   * ------------------------------------------------------------- */
  const fmt = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(2));
  const pct = (x) => `${Math.round(x * 100)}%`;
  const median = (xs) => {
    const s = xs.slice().sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  /** Nearest-rank percentile. */
  const percentile = (xs, p) => {
    const s = xs.slice().sort((a, b) => a - b);
    return s[Math.max(0, Math.ceil(p * s.length) - 1)];
  };
  const listJoin = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

  /* ---------------------------------------------------------------
   * 1. Workload profile
   * ------------------------------------------------------------- */
  function analyzeWorkload(procs) {
    const bursts = procs.map((p) => Number(p.burst));
    const arrivals = procs.map((p) => Number(p.arrival));
    const meanBurst = S.mean(bursts);
    const cv = meanBurst ? S.stdDev(bursts) / meanBurst : 0;
    const uniquePriorities = new Set(procs.map((p) => Number(p.priority))).size;

    // The rule of thumb: about 80% of CPU bursts should fit in one quantum.
    const suggestedQuantum = Math.max(1, percentile(bursts, 0.8));

    // Convoy effect: under FCFS, does a long job hold up several short ones?
    let convoy = null;
    if (procs.length >= 3) {
      const fcfs = S.computeMetrics(S.simulate(procs, 'FCFS'));
      const med = median(bursts);
      for (const L of fcfs.rows) {
        if (L.burst < 2 * med) continue;
        const victims = fcfs.rows.filter((r) => r !== L && r.burst <= med && r.arrival < L.completion && r.start >= L.completion);
        if (victims.length >= 2 && (!convoy || victims.length > convoy.victims.length)) {
          convoy = { pid: L.pid, burst: L.burst, victims: victims.map((v) => v.pid) };
        }
      }
    }

    return {
      count: procs.length,
      totalBurst: bursts.reduce((a, b) => a + b, 0),
      meanBurst,
      medianBurst: median(bursts),
      minBurst: Math.min(...bursts),
      maxBurst: Math.max(...bursts),
      cv,
      variability: cv < 0.35 ? 'low' : cv < 0.75 ? 'moderate' : 'high',
      allArriveTogether: new Set(arrivals).size === 1,
      firstArrival: Math.min(...arrivals),
      lastArrival: Math.max(...arrivals),
      uniquePriorities,
      suggestedQuantum,
      convoy,
    };
  }

  /* ---------------------------------------------------------------
   * 2-4. Simulate, score, penalise
   * ------------------------------------------------------------- */

  /** Min-max normalise one metric across all candidates: best = 1, worst = 0. */
  function normalise(values) {
    const best = Math.min(...values);
    const worst = Math.max(...values);
    return values.map((v) => (worst === best ? 1 : (worst - v) / (worst - best)));
  }

  function weightedScores(metricsList, weights) {
    const scores = metricsList.map(() => 0);
    for (const [key, w] of Object.entries(weights)) {
      const norm = normalise(metricsList.map((m) => m[key]));
      norm.forEach((n, i) => { scores[i] += w * n * 100; });
    }
    return scores;
  }

  /**
   * Processes that look starved: they waited much longer than average
   * AND were overtaken by processes that arrived after them.
   */
  function findStarved(m, profile) {
    const threshold = Math.max(2 * m.avgWT, 2 * profile.meanBurst);
    return m.rows
      .filter((r) => r.waiting > 0 && r.waiting >= threshold)
      .map((r) => ({
        pid: r.pid,
        waiting: r.waiting,
        overtakenBy: m.rows.filter((q) => q.arrival > r.arrival && q.completion < r.completion).length,
      }))
      .filter((s) => s.overtakenBy > 0);
  }

  function advise(procs, options) {
    const opts = Object.assign({ goal: 'balanced', burstKnown: true }, S.DEFAULT_OPTIONS, options || {});
    const goal = GOALS[opts.goal] || GOALS.balanced;
    const profile = analyzeWorkload(procs);

    const results = S.ALGORITHM_IDS.map((id) => {
      const sim = S.simulate(procs, id, opts);
      return { id, def: S.ALGORITHMS[id], sim, m: S.computeMetrics(sim) };
    });

    const base = weightedScores(results.map((r) => r.m), goal.weights);

    results.forEach((r, i) => {
      r.base = base[i];
      r.penalties = [];
      r.starved = r.def.starvation ? findStarved(r.m, profile) : [];
      // If burst times are unknown, SJF/SRTF/HRRN cannot actually be built.
      // They stay in the table as the theoretical benchmark, but can't be recommended.
      r.eligible = !(r.def.needsBurst && !opts.burstKnown);
      if (r.starved.length) {
        let pts = Math.min(PENALTY_STARVATION_CAP, PENALTY_PER_STARVED * r.starved.length);
        if (opts.goal === 'priority') pts /= 2; // delaying low-priority work is partly intended
        r.penalties.push({
          points: pts,
          text: `starvation risk for ${listJoin(r.starved.map((s) => s.pid))}`,
        });
      }
      r.score = Math.max(0, r.base - r.penalties.reduce((s, p) => s + p.points, 0));
    });

    // Rank: implementable first, then higher score; on a tie, the simpler algorithm wins.
    results.sort((a, b) => (b.eligible - a.eligible)
      || (Math.round(b.score * 10) - Math.round(a.score * 10))
      || (a.def.complexity - b.def.complexity));
    results.forEach((r, i) => { r.rank = i + 1; });

    const best = results[0];
    const runnerUp = results[1];
    const quantum = quantumStudy(procs, opts, goal, profile);

    return {
      goal: Object.assign({ id: opts.goal }, goal),
      options: opts,
      profile,
      results,
      best,
      runnerUp,
      reasons: explain(best, runnerUp, results, goal, profile, opts),
      cautions: cautionsFor(best, results, profile, opts, quantum),
      quantum,
    };
  }

  /* ---------------------------------------------------------------
   * 5. Explanations
   * ------------------------------------------------------------- */
  function explain(best, runnerUp, results, goal, profile, opts) {
    const reasons = [];
    const n = results.length;
    const fcfs = results.find((r) => r.id === 'FCFS');
    const topWeights = Object.entries(goal.weights).sort((a, b) => b[1] - a[1]);

    reasons.push(`Your goal is “${goal.label}”, so the score mostly weighs ${listJoin(topWeights.slice(0, 3).map(([k, w]) => `${METRICS[k].label} (${pct(w)})`))}.`);

    // Evidence on the two metrics that matter most for this goal,
    // compared only against algorithms that could actually be used.
    const pool = results.filter((r) => r.eligible);
    const scope = pool.length === n
      ? `all ${n} algorithms`
      : `the ${pool.length} algorithms that work without knowing burst times`;
    for (const [key] of topWeights.slice(0, 2)) {
      if (key === 'contextSwitches') continue;
      const v = best.m[key];
      const sorted = pool.map((r) => r.m[key]).sort((a, b) => a - b);
      const rank = sorted.indexOf(v) + 1;
      const label = METRICS[key].label;
      if (rank === 1) {
        const vsFcfs = best.id !== 'FCFS' && fcfs.m[key] > v ? ` (FCFS would give ${fmt(fcfs.m[key])})` : '';
        const joint = sorted.filter((x) => x === v).length > 1 ? 'joint-lowest' : 'lowest';
        reasons.push(`It has the ${joint} ${label} of ${scope}: ${fmt(v)}${vsFcfs}.`);
      } else {
        const leader = pool.find((r) => r.m[key] === sorted[0]);
        reasons.push(`Its ${label} is ${fmt(v)}, ${ordinal(rank)} best of ${scope}. ${leader.def.short} is lower at ${fmt(sorted[0])} but scores worse overall.`);
      }
    }

    // What about the workload makes this algorithm a good fit?
    const id = best.id;
    if (['SJF', 'SRTF', 'HRRN'].includes(id) && profile.variability !== 'low') {
      reasons.push(`Burst times vary ${profile.variability === 'high' ? 'a lot' : 'noticeably'} (coefficient of variation ${profile.cv.toFixed(2)}), so running short jobs first saves the most total waiting.`);
    }
    if (profile.convoy && id !== 'FCFS') {
      reasons.push(`Under FCFS, ${profile.convoy.pid} (burst ${profile.convoy.burst}) would hold up ${listJoin(profile.convoy.victims)}: the convoy effect. ${best.def.short} avoids it.`);
    }
    if (id === 'RR' || id === 'MLFQ') {
      const maxRT = Math.max(...best.m.rows.map((r) => r.response));
      reasons.push(maxRT === 0
        ? `Time slicing (q = ${opts.quantum}) gives every process the CPU the moment it arrives.`
        : `Time slicing (q = ${opts.quantum}) gets every process onto the CPU within ${maxRT} time units of arriving.`);
    }
    if (id === 'MLFQ') {
      reasons.push('MLFQ learns which processes are CPU-hungry and moves them to lower queues, without needing to know burst times in advance.');
    }
    if (['PRIORITY', 'PRIORITY_P', 'PRIORITY_AGING'].includes(id) && profile.uniquePriorities > 1) {
      const top = Math.min(...best.m.rows.map((r) => r.priority));
      const high = best.m.rows.filter((r) => r.priority === top);
      const rest = best.m.rows.filter((r) => r.priority !== top);
      reasons.push(`Highest-priority processes (priority ${top}) wait ${fmt(S.mean(high.map((r) => r.waiting)))} on average, versus ${fmt(S.mean(rest.map((r) => r.waiting)))} for the rest.`);
    }
    if (id === 'PRIORITY_AGING') {
      reasons.push(`Aging (one priority level per ${opts.agingInterval} time units of waiting) stops low-priority processes from starving.`);
    }
    if (id === 'FCFS') {
      reasons.push(profile.variability === 'low'
        ? `Bursts are similar in length (coefficient of variation ${profile.cv.toFixed(2)}), so reordering gains little and FCFS has the least overhead.`
        : `FCFS keeps scheduler overhead at the minimum: no preemption and only ${best.m.contextSwitches} context switches.`);
    }

    // Would an algorithm that needs burst times have done better?
    const benchmark = results.find((r) => !r.eligible && r.score > best.score);
    if (benchmark) {
      reasons.push(`${benchmark.def.name} would score higher (${benchmark.score.toFixed(1)}), but it needs burst times in advance, which you said are unknown. It is listed only as a theoretical benchmark.`);
    }

    // Why not the runner-up?
    if (runnerUp) {
      const gap = best.score - runnerUp.score;
      let why;
      if (Math.abs(gap) < 0.05) {
        why = `The scores tie; ${best.def.short} wins because it is simpler, so the scheduler itself costs less.`;
      } else if (runnerUp.penalties.length) {
        why = `It ${runnerUp.penalties.map((p) => p.text).join(' and ')}.`;
      } else {
        // Find the weighted metric where the runner-up loses the most ground.
        let worstKey = null;
        let worstLoss = 0;
        for (const [key, w] of Object.entries(goal.weights)) {
          const loss = w * (runnerUp.m[key] - best.m[key]) / (Math.max(...results.map((r) => r.m[key])) || 1);
          if (loss > worstLoss) { worstLoss = loss; worstKey = key; }
        }
        why = worstKey
          ? `Its ${METRICS[worstKey].label} is higher (${fmt(runnerUp.m[worstKey])} vs ${fmt(best.m[worstKey])}).`
          : 'It is slightly behind on the weighted metrics.';
      }
      reasons.push(`Runner-up is ${runnerUp.def.name} with ${runnerUp.score.toFixed(1)} points. ${why}`);
    }

    return reasons;
  }

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function cautionsFor(best, results, profile, opts, quantum) {
    const out = [];
    if (best.def.needsBurst) {
      out.push(`${best.def.short} assumes burst times are known in advance. A real OS has to predict them, typically by exponential averaging: τ(n+1) = α·t(n) + (1 − α)·τ(n).`);
    }
    for (const s of best.starved) {
      out.push(`${s.pid} waited ${s.waiting} time units and was overtaken by ${s.overtakenBy} later arrival${s.overtakenBy > 1 ? 's' : ''}: a sign of starvation. Aging would fix this.`);
    }
    if (best.id === 'MLFQ') {
      out.push('Processes in the lowest MLFQ queue can starve if the upper queues stay busy. Real systems add a periodic priority boost.');
    }
    if ((best.id === 'RR' || best.id === 'MLFQ') && quantum.verdict.level !== 'ok') {
      out.push(quantum.verdict.text);
    }
    if (best.m.csTime > 0 && best.m.csTime / best.m.span > 0.15) {
      out.push(`Context switching uses ${pct(best.m.csTime / best.m.span)} of the CPU time in this schedule. Fewer switches, or a larger quantum, would help.`);
    }
    if (opts.goal === 'priority' && profile.uniquePriorities === 1) {
      out.push('All processes have the same priority, so priority scheduling has nothing to act on here. Give processes different priorities to see it matter.');
    }
    return out;
  }

  /* ---------------------------------------------------------------
   * 6. Time quantum study for Round Robin
   * ------------------------------------------------------------- */
  function quantumStudy(procs, opts, goal, profile) {
    const maxQ = Math.min(profile.maxBurst, 40);
    const runs = [];
    for (let q = 1; q <= maxQ; q++) {
      const m = S.computeMetrics(S.simulate(procs, 'RR', Object.assign({}, opts, { quantum: q })));
      runs.push({ q, m, avgWT: m.avgWT, avgTAT: m.avgTAT, avgRT: m.avgRT, contextSwitches: m.contextSwitches });
    }
    const scores = weightedScores(runs.map((r) => r.m), goal.weights);
    let bestIdx = 0;
    scores.forEach((sc, i) => { if (sc >= scores[bestIdx] - 1e-9) bestIdx = i; }); // ties -> larger q
    const bestRun = runs[bestIdx];
    const q = opts.quantum;
    const userIdx = runs.findIndex((r) => r.q === q);
    const userRun = runs[userIdx];
    runs.forEach((r) => { delete r.m; });

    // Verdict on the user's quantum, based on the measured sweep above.
    let verdict;
    if (q >= profile.maxBurst) {
      verdict = { level: 'large', text: `The quantum (${q}) is at least as long as every burst, so Round Robin behaves exactly like FCFS.` };
    } else if (!userRun || scores[userIdx] >= scores[bestIdx] - 5) {
      verdict = { level: 'ok', text: `The quantum (${q}) is close to the best one measured for your goal (q = ${bestRun.q}).` };
    } else if (q < bestRun.q) {
      const fcfsNote = bestRun.q >= profile.maxBurst
        ? ' At that size every burst fits in one quantum, so Round Robin becomes FCFS: time slicing does not pay off for this workload.'
        : '';
      verdict = { level: 'small', text: `The quantum (${q}) is on the small side: raising it to ${bestRun.q} would cut context switches from ${userRun.contextSwitches} to ${bestRun.contextSwitches} and score better for your goal.${fcfsNote}` };
    } else {
      verdict = { level: 'large', text: `The quantum (${q}) is on the large side: lowering it to ${bestRun.q} would bring average response time from ${fmt(userRun.avgRT)} down to ${fmt(bestRun.avgRT)}.` };
    }

    return { runs, bestQ: bestRun.q, suggested: profile.suggestedQuantum, current: q, verdict };
  }

  const api = { GOALS, METRICS, analyzeWorkload, advise, quantumStudy, fmt };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CSA = Object.assign(root.CSA || {}, api);
})(typeof window !== 'undefined' ? window : globalThis);
