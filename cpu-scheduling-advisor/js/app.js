/**
 * app.js
 * UI wiring: reads the workload and settings, runs the advisor, and
 * renders the recommendation, tables, charts and the schedule explorer.
 * Everything re-runs live (debounced) whenever an input changes.
 */
(function () {
  'use strict';

  const { ALGORITHMS, ALGORITHM_IDS, validateWorkload, advise, GOALS, PRESETS, randomWorkload, fmt } = window.CSA;
  const { gantt, barPanel, lineChart, bindLineHover, processFill, esc } = window.CSA.charts;

  const $ = (id) => document.getElementById(id);
  const el = {
    presetSelect: $('presetSelect'), presetNote: $('presetNote'), randomBtn: $('randomBtn'),
    procBody: $('procBody'), addBtn: $('addBtn'), clearBtn: $('clearBtn'), errors: $('errors'),
    goalSelect: $('goalSelect'), goalDesc: $('goalDesc'),
    quantum: $('quantum'), cs: $('cs'), aging: $('aging'), burstKnown: $('burstKnown'),
    verdict: $('verdict'), facts: $('facts'), compare: $('compareTable'), bars: $('bars'),
    tabs: $('algoTabs'), ganttBox: $('ganttBox'), playBtn: $('playBtn'), stepBack: $('stepBack'),
    stepFwd: $('stepFwd'), slider: $('timeSlider'), timeOut: $('timeOut'), stateBox: $('stateBox'),
    procResults: $('procResults'), quantumIntro: $('quantumIntro'), qLegend: $('qLegend'),
    qTimes: $('qTimes'), qSwitches: $('qSwitches'), quantumVerdict: $('quantumVerdict'),
    refGrid: $('refGrid'), themeToggle: $('themeToggle'), tooltip: $('tooltip'),
  };

  const state = {
    procs: [],
    report: null,
    selected: null,   // algorithm shown in the explorer
    time: 0,
    timer: null,
    ganttUnit: 28,
  };

  /* ---------------------------------------------------------------
   * Tooltip (shared by every chart)
   * ------------------------------------------------------------- */
  const tooltip = {
    show(text, x, y) {
      const t = el.tooltip;
      t.textContent = text;
      t.hidden = false;
      const r = t.getBoundingClientRect();
      const left = Math.min(x + 14, window.innerWidth - r.width - 8);
      const top = y + 16 + r.height > window.innerHeight ? y - r.height - 10 : y + 16;
      t.style.left = `${left}px`;
      t.style.top = `${top}px`;
    },
    hide() { el.tooltip.hidden = true; },
  };
  document.addEventListener('pointermove', (e) => {
    const target = e.target.closest && e.target.closest('[data-tip]');
    if (target) tooltip.show(target.getAttribute('data-tip'), e.clientX, e.clientY);
    else if (!e.target.closest || !e.target.closest('.hover-overlay')) tooltip.hide();
  });

  /* ---------------------------------------------------------------
   * Input: process table
   * ------------------------------------------------------------- */
  function swatchHTML(idx) {
    return `<span class="swatch${idx >= 8 ? ' striped' : ''}" style="--c:${processFill(idx)}" aria-hidden="true"></span>`;
  }

  function renderProcRows() {
    el.procBody.innerHTML = state.procs.map((p, i) => `
      <tr data-row="${i}">
        <td>${swatchHTML(i)}<input type="text" data-field="pid" value="${esc(p.pid)}" aria-label="Process ${i + 1} ID" maxlength="12"></td>
        <td><input type="number" data-field="arrival" min="0" step="1" value="${esc(p.arrival)}" aria-label="Process ${i + 1} arrival time"></td>
        <td><input type="number" data-field="burst" min="1" step="1" value="${esc(p.burst)}" aria-label="Process ${i + 1} burst time"></td>
        <td><input type="number" data-field="priority" min="0" step="1" value="${esc(p.priority)}" aria-label="Process ${i + 1} priority"></td>
        <td><button type="button" class="btn icon" data-remove="${i}" aria-label="Remove process ${i + 1}" title="Remove">✕</button></td>
      </tr>`).join('');
  }

  el.procBody.addEventListener('input', (e) => {
    const row = e.target.closest('tr');
    const field = e.target.dataset.field;
    if (!row || !field) return;
    state.procs[+row.dataset.row][field] = e.target.value;
    markCustom();
    scheduleAnalyse();
  });
  el.procBody.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn) return;
    state.procs.splice(+btn.dataset.remove, 1);
    renderProcRows();
    markCustom();
    analyse();
  });

  el.addBtn.addEventListener('click', () => {
    const used = new Set(state.procs.map((p) => String(p.pid)));
    let n = state.procs.length + 1;
    while (used.has(`P${n}`)) n++;
    const lastArrival = state.procs.length ? Math.max(...state.procs.map((p) => Number(p.arrival) || 0)) : 0;
    state.procs.push({ pid: `P${n}`, arrival: lastArrival + 1, burst: 3, priority: 2 });
    renderProcRows();
    markCustom();
    analyse();
    const inputs = el.procBody.querySelectorAll('tr:last-child input');
    if (inputs.length) inputs[0].focus();
  });
  el.clearBtn.addEventListener('click', () => {
    state.procs = [];
    renderProcRows();
    markCustom();
    analyse();
  });
  el.randomBtn.addEventListener('click', () => {
    state.procs = randomWorkload();
    renderProcRows();
    markCustom();
    el.presetNote.textContent = 'Randomly generated workload. Press Random again for another.';
    analyse();
  });

  /* ---------------------------------------------------------------
   * Input: presets and settings
   * ------------------------------------------------------------- */
  el.presetSelect.innerHTML = `<option value="custom">Your own workload</option>${
    PRESETS.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}`;

  function loadPreset(id) {
    const preset = PRESETS.find((p) => p.id === id);
    if (!preset) return;
    state.procs = preset.processes.map((p) => Object.assign({}, p));
    const s = preset.settings || {};
    if (s.goal) el.goalSelect.value = s.goal;
    if (s.quantum) el.quantum.value = s.quantum;
    if (s.contextSwitch !== undefined) el.cs.value = s.contextSwitch;
    if (s.agingInterval) el.aging.value = s.agingInterval;
    el.presetSelect.value = id;
    el.presetNote.textContent = preset.note;
    state.selected = null;
    renderProcRows();
    updateGoalDesc();
    analyse();
  }
  function markCustom() {
    el.presetSelect.value = 'custom';
    el.presetNote.textContent = '';
  }
  el.presetSelect.addEventListener('change', () => {
    if (el.presetSelect.value !== 'custom') loadPreset(el.presetSelect.value);
  });

  el.goalSelect.innerHTML = Object.entries(GOALS).map(([id, g]) => `<option value="${id}">${esc(g.label)}</option>`).join('');
  function updateGoalDesc() { el.goalDesc.textContent = GOALS[el.goalSelect.value].description; }
  el.goalSelect.addEventListener('change', () => { updateGoalDesc(); analyse(); });
  [el.quantum, el.cs, el.aging].forEach((input) => input.addEventListener('input', scheduleAnalyse));
  el.burstKnown.addEventListener('change', analyse);

  function readSettings(errors) {
    const intIn = (input, min, label) => {
      const v = Number(input.value);
      const ok = input.value.trim() !== '' && Number.isInteger(v) && v >= min;
      input.setAttribute('aria-invalid', ok ? 'false' : 'true');
      if (!ok) errors.push(`${label} must be a whole number, ${min} or more.`);
      return v;
    };
    return {
      goal: el.goalSelect.value,
      quantum: intIn(el.quantum, 1, 'Time quantum'),
      contextSwitch: intIn(el.cs, 0, 'Context switch cost'),
      agingInterval: intIn(el.aging, 1, 'Aging interval'),
      burstKnown: el.burstKnown.checked,
    };
  }

  /* ---------------------------------------------------------------
   * Analyse
   * ------------------------------------------------------------- */
  let debounce = null;
  function scheduleAnalyse() {
    clearTimeout(debounce);
    debounce = setTimeout(analyse, 250);
  }

  function analyse() {
    stopPlayback();
    const errors = validateWorkload(state.procs);
    const settings = readSettings(errors);

    // Flag individual invalid cells.
    el.procBody.querySelectorAll('tr').forEach((tr, i) => {
      const p = state.procs[i];
      const bad = {
        pid: !String(p.pid).trim() || state.procs.findIndex((q) => String(q.pid).trim() === String(p.pid).trim()) !== i,
        arrival: !(Number.isInteger(Number(p.arrival)) && String(p.arrival).trim() !== '' && Number(p.arrival) >= 0),
        burst: !(Number.isInteger(Number(p.burst)) && String(p.burst).trim() !== '' && Number(p.burst) >= 1),
        priority: !(Number.isInteger(Number(p.priority)) && String(p.priority).trim() !== '' && Number(p.priority) >= 0),
      };
      tr.querySelectorAll('input').forEach((inp) => inp.setAttribute('aria-invalid', bad[inp.dataset.field] ? 'true' : 'false'));
    });

    if (errors.length) {
      el.errors.innerHTML = `<ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
      el.verdict.innerHTML = '<p class="empty-state">Fix the highlighted fields and the recommendation will update.</p>';
      document.querySelectorAll('.block').forEach((b) => { b.style.opacity = '0.35'; });
      return;
    }
    el.errors.innerHTML = '';
    document.querySelectorAll('.block').forEach((b) => { b.style.opacity = ''; });

    const procs = state.procs.map((p) => ({
      pid: String(p.pid).trim(), arrival: Number(p.arrival), burst: Number(p.burst), priority: Number(p.priority),
    }));
    state.report = advise(procs, settings);
    if (!state.selected || !ALGORITHMS[state.selected]) state.selected = state.report.best.id;

    renderVerdict();
    renderFacts();
    renderCompare();
    renderBars();
    renderExplorer(true);
    renderQuantum();
  }

  /* ---------------------------------------------------------------
   * Recommendation panel
   * ------------------------------------------------------------- */
  const WARN_ICON = '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2 19 18H1Z" fill="var(--warn)"/><rect x="9" y="7" width="2" height="6" rx="1" fill="#172033"/><circle cx="10" cy="15.2" r="1.15" fill="#172033"/></svg>';

  function tagsFor(r) {
    const d = r.def;
    return [
      d.preemptive ? 'Preemptive' : 'Non-preemptive',
      d.needsBurst ? 'Needs burst times' : 'Burst times not needed',
      d.starvation ? 'Can starve processes' : 'Starvation-free',
    ];
  }

  function fitUnit(container, makespan, min, max) {
    const avail = Math.max(200, container.clientWidth - 4);
    return Math.max(min, Math.min(max, Math.floor(avail / Math.max(1, makespan))));
  }

  function renderVerdict() {
    const { best, goal, reasons, cautions } = state.report;
    const m = best.m;
    el.verdict.innerHTML = `
      <p class="for">Recommended for “${esc(goal.label)}”</p>
      <h2 class="algo-name"><span class="sr-only">Recommendation: </span>${esc(best.def.name)}</h2>
      <div class="tags">${tagsFor(best).map((t) => `<span class="tag">${t}</span>`).join('')}</div>
      <div class="score-row">
        <span class="score-num">${best.score.toFixed(1)} <small>/ 100</small></span>
        <div class="meter" role="img" aria-label="Score ${best.score.toFixed(1)} out of 100"><span style="width:${best.score}%"></span></div>
      </div>
      <p class="score-note">Scores are relative: 100 would mean the best of all nine algorithms on every measure your goal weighs.</p>
      <div class="mini-gantt" id="miniGantt"></div>
      <p class="mini-gantt-cap">Its schedule for your workload: average waiting ${fmt(m.avgWT)}, turnaround ${fmt(m.avgTAT)}, response ${fmt(m.avgRT)}.</p>
      <h3>Why this algorithm</h3>
      <ul>${reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      ${cautions.length ? `<h3>Watch out for</h3><ul class="cautions">${cautions.map((c) => `<li>${WARN_ICON}<span>${esc(c)}</span></li>`).join('')}</ul>` : ''}
    `;
    const box = $('miniGantt');
    const unit = fitUnit(box, best.sim.ticks.length, 9, 36);
    box.innerHTML = gantt(best.sim, { unit, barH: 30, compact: true });
  }

  /* ---------------------------------------------------------------
   * Workload profile
   * ------------------------------------------------------------- */
  function renderFacts() {
    const pr = state.report.profile;
    const fact = (label, value, small) => `<div><dt>${label}</dt><dd>${value}${small ? `<small>${small}</small>` : ''}</dd></div>`;
    const variability = { low: 'Low', moderate: 'Moderate', high: 'High' }[pr.variability];
    el.facts.innerHTML = [
      fact('Processes', pr.count, `${pr.totalBurst} time units of CPU work in total`),
      fact('Burst times', pr.minBurst === pr.maxBurst ? pr.minBurst : `${pr.minBurst} to ${pr.maxBurst}`, `Mean ${fmt(pr.meanBurst)}, median ${fmt(pr.medianBurst)}`),
      fact('Burst variability', variability, `Coefficient of variation ${pr.cv.toFixed(2)}. Higher means shortest-job policies help more.`),
      fact('Arrivals', pr.allArriveTogether ? `All at t = ${pr.firstArrival}` : 'Staggered', pr.allArriveTogether ? 'Every process is ready at once' : `From t = ${pr.firstArrival} to t = ${pr.lastArrival}`),
      fact('Priority levels', pr.uniquePriorities, pr.uniquePriorities === 1 ? 'All equal, so priority scheduling behaves like FCFS' : 'Lower number means more important'),
      fact('Quantum rule of thumb', `q ≈ ${pr.suggestedQuantum}`, '80% of bursts fit in one quantum'),
      fact('Convoy risk', pr.convoy ? 'Yes' : 'None found', pr.convoy ? `Under FCFS, ${esc(pr.convoy.pid)} delays ${esc(pr.convoy.victims.join(', '))}` : 'No long job blocks several short ones under FCFS'),
    ].join('');
  }

  /* ---------------------------------------------------------------
   * Comparison table
   * ------------------------------------------------------------- */
  const COLS = [
    { key: 'avgWT', label: 'Avg wait', better: 'low', format: (v) => v.toFixed(2) },
    { key: 'avgTAT', label: 'Avg turnaround', better: 'low', format: (v) => v.toFixed(2) },
    { key: 'avgRT', label: 'Avg response', better: 'low', format: (v) => v.toFixed(2) },
    { key: 'maxWT', label: 'Worst wait', better: 'low' },
    { key: 'contextSwitches', label: 'Switches', better: 'low' },
    { key: 'cpuUtil', label: 'CPU use', better: 'high', format: (v) => `${(v * 100).toFixed(0)}%` },
  ];

  function renderCompare() {
    const { results, best } = state.report;
    const bestVals = {};
    COLS.forEach((c) => {
      const vals = results.map((r) => r.m[c.key]);
      const allSame = vals.every((v) => Math.abs(v - vals[0]) < 1e-9);
      // Mark the best value, unless every algorithm is the same (nothing to compare).
      bestVals[c.key] = allSame ? NaN : c.better === 'low' ? Math.min(...vals) : Math.max(...vals);
    });
    const head = `<thead><tr><th scope="col">Rank</th><th scope="col">Algorithm</th><th scope="col">Score</th>${COLS.map((c) => `<th scope="col">${c.label}</th>`).join('')}</tr></thead>`;
    const body = results.map((r) => {
      const tags = [];
      if (!r.eligible) tags.push('<span class="tag">Benchmark only</span>');
      if (r.starved.length) tags.push('<span class="tag">Starvation risk</span>');
      const cls = [r.id === best.id ? 'is-best' : '', r.id === state.selected ? 'is-selected' : '', !r.eligible ? 'is-benchmark' : ''].join(' ');
      const cells = COLS.map((c) => {
        const v = r.m[c.key];
        const isBest = Math.abs(v - bestVals[c.key]) < 1e-9;
        const shown = c.format ? c.format(v) : fmt(v);
        return `<td class="${isBest ? 'lowest' : ''}">${shown}${isBest ? '<span class="sr-only"> (best)</span>' : ''}</td>`;
      }).join('');
      return `<tr class="${cls}" data-algo="${r.id}" tabindex="0" aria-label="Show ${esc(r.def.name)} schedule">
        <td>${r.eligible ? r.rank : '–'}</td>
        <td><span class="algo-cell">${esc(r.def.name)}${tags.join('')}</span></td>
        <td>${r.score.toFixed(1)}</td>${cells}</tr>`;
    }).join('');
    el.compare.innerHTML = head + `<tbody>${body}</tbody>`;
  }
  const pickFromTable = (e) => {
    const tr = e.target.closest('tr[data-algo]');
    if (!tr) return;
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    selectAlgo(tr.dataset.algo);
    $('explorer').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  el.compare.addEventListener('click', pickFromTable);
  el.compare.addEventListener('keydown', pickFromTable);

  /* ---------------------------------------------------------------
   * Bar small multiples
   * ------------------------------------------------------------- */
  function renderBars() {
    const { results, best } = state.report;
    const metrics = [
      { key: 'avgWT', title: 'Average waiting time' },
      { key: 'avgTAT', title: 'Average turnaround time' },
      { key: 'avgRT', title: 'Average response time' },
    ];
    // One shared scale so the three panels can be compared directly.
    const max = Math.max(...results.flatMap((r) => metrics.map((mt) => r.m[mt.key])));
    const width = Math.max(280, Math.floor((el.bars.clientWidth - 56) / (window.innerWidth > 980 ? 3 : 1)));
    el.bars.innerHTML = metrics.map((mt) => {
      const rows = results.map((r) => ({
        label: r.def.short,
        value: r.m[mt.key],
        display: fmt(r.m[mt.key]),
        highlight: r.id === best.id,
        muted: !r.eligible,
        tip: `${r.def.name}: ${mt.title.toLowerCase()} ${fmt(r.m[mt.key])}${!r.eligible ? ' (benchmark only)' : ''}`,
      }));
      return `<div><h3>${mt.title}</h3>${barPanel({ title: mt.title, rows, max, width })}</div>`;
    }).join('');
  }

  /* ---------------------------------------------------------------
   * Schedule explorer
   * ------------------------------------------------------------- */
  function selectAlgo(id) {
    state.selected = id;
    stopPlayback();
    renderCompare();
    renderExplorer(true);
  }

  function currentResult() {
    return state.report.results.find((r) => r.id === state.selected);
  }

  function renderExplorer(resetTime) {
    const { results, best } = state.report;
    el.tabs.innerHTML = ALGORITHM_IDS.map((id) => {
      const r = results.find((x) => x.id === id);
      return `<button type="button" role="tab" data-algo="${id}" aria-selected="${id === state.selected}" title="${esc(r.def.name)}">${esc(r.def.short)}${id === best.id ? '<span class="star" aria-label="recommended">★</span>' : ''}</button>`;
    }).join('');

    const r = currentResult();
    const end = r.sim.ticks.length;
    state.ganttUnit = fitUnit(el.ganttBox, end, 16, 56) ;
    if (resetTime) state.time = 0;
    state.time = Math.min(state.time, end);
    el.ganttBox.innerHTML = gantt(r.sim, { unit: state.ganttUnit, barH: 44, cursor: state.time });
    el.slider.max = end;
    renderResultsTable(r);
    renderTime();
  }

  el.tabs.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-algo]');
    if (b) selectAlgo(b.dataset.algo);
  });
  el.tabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = ALGORITHM_IDS.indexOf(state.selected);
    const next = ALGORITHM_IDS[(i + (e.key === 'ArrowRight' ? 1 : -1) + ALGORITHM_IDS.length) % ALGORITHM_IDS.length];
    selectAlgo(next);
    el.tabs.querySelector(`[data-algo="${next}"]`).focus();
  });

  function renderResultsTable(r) {
    const head = '<thead><tr><th scope="col">Process</th><th scope="col">Arrival</th><th scope="col">Burst</th><th scope="col">Priority</th><th scope="col">First run</th><th scope="col">Completion</th><th scope="col">Turnaround</th><th scope="col">Waiting</th><th scope="col">Response</th></tr></thead>';
    const rows = r.m.rows.map((row) => `<tr data-idx="${row.idx}">
      <td><span class="algo-cell">${swatchHTML(row.idx)}${esc(row.pid)}</span></td>
      <td>${row.arrival}</td><td>${row.burst}</td><td>${row.priority}</td><td>${row.start}</td>
      <td>${row.completion}</td><td>${row.turnaround}</td><td>${row.waiting}</td><td>${row.response}</td></tr>`).join('');
    const m = r.m;
    const foot = `<tfoot><tr><td><strong>Average</strong></td><td></td><td></td><td></td><td></td><td></td><td><strong>${fmt(m.avgTAT)}</strong></td><td><strong>${fmt(m.avgWT)}</strong></td><td><strong>${fmt(m.avgRT)}</strong></td></tr></tfoot>`;
    el.procResults.innerHTML = head + `<tbody>${rows}</tbody>` + foot;
  }

  function chip(pid, idx, dim) {
    return `<span class="chip${dim ? ' dim' : ''}">${idx !== undefined ? swatchHTML(idx) : ''}${esc(pid)}</span>`;
  }

  function renderTime() {
    const r = currentResult();
    const t = state.time;
    const end = r.sim.ticks.length;
    el.slider.value = t;
    el.timeOut.textContent = `t = ${t}`;

    const cursor = el.ganttBox.querySelector('.g-cursor');
    if (cursor) {
      cursor.setAttribute('x1', t * state.ganttUnit);
      cursor.setAttribute('x2', t * state.ganttUnit);
    }
    const pidIdx = new Map(r.sim.processes.map((p) => [p.pid, p.idx]));

    let cpuHTML;
    let queuesHTML;
    let runningIdx = null;
    if (t >= end) {
      cpuHTML = '<div class="cpu-now">Done <small>all processes finished</small></div>';
      queuesHTML = '<span class="none">Empty</span>';
    } else {
      const tk = r.sim.ticks[t];
      if (tk.cpu === 'IDLE') {
        cpuHTML = '<div class="cpu-now">Idle <small>nothing is ready</small></div>';
      } else if (tk.cpu === 'CS') {
        cpuHTML = `<div class="cpu-now">Switching <small>context switch to ${esc(tk.to)}</small></div>`;
      } else {
        runningIdx = tk.idx;
        cpuHTML = `<div class="cpu-now">${swatchHTML(tk.idx)}${esc(tk.cpu)} <small>runs ${t} to ${t + 1}${tk.level !== undefined ? `, from Q${tk.level}` : ''}</small></div>`;
      }
      queuesHTML = tk.queues.map((q) => `<div class="queue-row">${tk.queues.length > 1 ? `<span class="qlabel">${esc(q.label)}</span>` : ''}${
        q.pids.length ? q.pids.map((pid) => chip(pid, pidIdx.get(pid))).join('') : '<span class="none">Empty</span>'}</div>`).join('');
    }
    const finished = r.sim.processes.filter((p) => p.finish <= t);
    const notArrived = r.sim.processes.filter((p) => p.arrival > t);

    el.stateBox.innerHTML = `
      <div><h4>CPU at t = ${t}</h4>${cpuHTML}</div>
      <div><h4>Ready queue${r.id === 'MLFQ' ? 's' : ''} (next to run first)</h4>${queuesHTML}</div>
      <div>
        <h4>Finished</h4><div class="chips">${finished.length ? finished.map((p) => chip(p.pid, p.idx)).join('') : '<span class="none">None yet</span>'}</div>
        <h4 style="margin-top:10px">Not arrived yet</h4><div class="chips">${notArrived.length ? notArrived.map((p) => chip(`${p.pid} at ${p.arrival}`, p.idx, true)).join('') : '<span class="none">None</span>'}</div>
      </div>`;

    el.procResults.querySelectorAll('tbody tr').forEach((tr) => {
      tr.classList.toggle('is-active', Number(tr.dataset.idx) === runningIdx);
    });
  }

  function setTime(t) {
    const end = currentResult().sim.ticks.length;
    state.time = Math.max(0, Math.min(end, t));
    renderTime();
  }
  function stopPlayback() {
    clearInterval(state.timer);
    state.timer = null;
    el.playBtn.textContent = 'Play';
  }
  el.playBtn.addEventListener('click', () => {
    if (state.timer) { stopPlayback(); return; }
    const end = currentResult().sim.ticks.length;
    if (state.time >= end) setTime(0);
    el.playBtn.textContent = 'Pause';
    state.timer = setInterval(() => {
      if (state.time >= currentResult().sim.ticks.length) { stopPlayback(); return; }
      setTime(state.time + 1);
    }, 650);
  });
  el.stepBack.addEventListener('click', () => { stopPlayback(); setTime(state.time - 1); });
  el.stepFwd.addEventListener('click', () => { stopPlayback(); setTime(state.time + 1); });
  el.slider.addEventListener('input', () => { stopPlayback(); setTime(Number(el.slider.value)); });
  el.ganttBox.addEventListener('click', (e) => {
    const svg = el.ganttBox.querySelector('svg');
    if (!svg) return;
    const x = e.clientX - svg.getBoundingClientRect().left;
    stopPlayback();
    setTime(Math.floor(x / state.ganttUnit));
  });

  /* ---------------------------------------------------------------
   * Time quantum study
   * ------------------------------------------------------------- */
  function renderQuantum() {
    const qs = state.report.quantum;
    const xs = qs.runs.map((r) => r.q);
    el.quantumIntro.textContent = xs.length > 1
      ? `Round Robin was re-run for every quantum from 1 to ${xs[xs.length - 1]} on your workload. The dashed line is your quantum; the solid line is the best one measured for your goal.`
      : 'Every burst is 1 time unit long, so the quantum makes no difference here.';

    const series = [
      { name: 'Average waiting', short: 'Waiting', key: 'avgWT', color: 'var(--series-1)' },
      { name: 'Average turnaround', short: 'Turnaround', key: 'avgTAT', color: 'var(--series-2)' },
      { name: 'Average response', short: 'Response', key: 'avgRT', color: 'var(--series-3)' },
    ].map((s) => Object.assign(s, { values: qs.runs.map((r) => r[s.key]) }));

    const markers = [];
    if (qs.current <= xs[xs.length - 1]) markers.push({ x: qs.current, cls: 'current' });
    markers.push({ x: qs.bestQ, cls: 'best' });

    el.qLegend.innerHTML = series.map((s) => `<span class="key"><i class="swatch line" style="--c:${s.color}"></i>${s.name}</span>`).join('')
      + `<span class="key"><i class="dash"></i>Your q = ${qs.current}</span><span class="key"><i class="solid"></i>Best q = ${qs.bestQ}</span>`;

    const w1 = Math.max(320, el.qTimes.clientWidth || 600);
    const c1 = lineChart({ title: 'Average times versus time quantum', xs, series, width: w1, height: 260, xLabel: 'Time quantum', markers });
    el.qTimes.innerHTML = c1.svg;
    bindLineHover(el.qTimes, c1.geometry, tooltip, (i) => `q = ${xs[i]}: waiting ${fmt(series[0].values[i])}, turnaround ${fmt(series[1].values[i])}, response ${fmt(series[2].values[i])}`);

    const sw = [{ name: 'Context switches', key: 'contextSwitches', color: 'var(--series-7)', values: qs.runs.map((r) => r.contextSwitches) }];
    const w2 = Math.max(280, el.qSwitches.clientWidth || 400);
    const c2 = lineChart({ title: 'Context switches versus time quantum', xs, series: sw, width: w2, height: 260, xLabel: 'Time quantum', markers });
    el.qSwitches.innerHTML = c2.svg;
    bindLineHover(el.qSwitches, c2.geometry, tooltip, (i) => `q = ${xs[i]}: ${sw[0].values[i]} context switches`);

    el.quantumVerdict.textContent = `${qs.verdict.text} The rule of thumb (80% of bursts fit in one quantum) gives q ≈ ${qs.suggested} for these bursts.`;
  }

  /* ---------------------------------------------------------------
   * Algorithm reference (static)
   * ------------------------------------------------------------- */
  el.refGrid.innerHTML = ALGORITHM_IDS.map((id) => {
    const a = ALGORITHMS[id];
    const yn = (b) => (b ? 'Yes' : 'No');
    return `<article class="ref-item">
      <h3>${esc(a.name)}<span>${esc(a.short)}</span></h3>
      <p>${esc(a.summary)}</p>
      <dl>
        <dt>Preemptive</dt><dd>${yn(a.preemptive)}</dd>
        <dt>Needs burst times</dt><dd>${yn(a.needsBurst)}</dd>
        <dt>Can starve</dt><dd>${yn(a.starvation)}</dd>
        <dt>Best for</dt><dd>${esc(a.bestFor)}</dd>
      </dl>
    </article>`;
  }).join('');

  /* ---------------------------------------------------------------
   * Theme toggle
   * ------------------------------------------------------------- */
  const root = document.documentElement;
  const isDark = () => root.dataset.theme === 'dark' || (!root.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  function syncThemeButton() {
    el.themeToggle.textContent = isDark() ? 'Light theme' : 'Dark theme';
    el.themeToggle.setAttribute('aria-pressed', String(isDark()));
  }
  try {
    const saved = localStorage.getItem('csa-theme');
    if (saved) root.dataset.theme = saved;
  } catch (e) { /* storage unavailable */ }
  el.themeToggle.addEventListener('click', () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    try { localStorage.setItem('csa-theme', root.dataset.theme); } catch (e) { /* ignore */ }
    syncThemeButton();
  });
  syncThemeButton();

  /* ---------------------------------------------------------------
   * Redraw charts on resize (their widths are computed)
   * ------------------------------------------------------------- */
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!state.report) return;
      renderVerdict();
      renderBars();
      renderExplorer(false);
      renderQuantum();
    }, 200);
  });

  /* ---------------------------------------------------------------
   * Start with an example
   * ------------------------------------------------------------- */
  el.burstKnown.checked = false;
  loadPreset('stallings');
})();
