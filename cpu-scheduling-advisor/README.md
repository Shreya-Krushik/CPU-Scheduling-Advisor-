# CPU Scheduling Advisor

A website that recommends a CPU scheduling algorithm for a given workload.

You enter a set of processes (arrival time, burst time, priority) and choose what the system should optimise for: interactive response, batch throughput, priority, fairness, or a balance of these. The advisor:

1. simulates **nine scheduling algorithms** on the workload with a tick-by-tick dispatcher,
2. computes the standard metrics (waiting, turnaround, response, CPU utilisation, context switches),
3. scores every algorithm against your goal,
4. **recommends one and explains why**, with warnings about starvation, convoy effects and the time quantum.

Everything runs in the browser. There is no server, no build step and nothing to install.

---

## How to run

**Option 1, simplest:** double-click `index.html`. It opens in any modern browser and works offline.

**Option 2, local server** (optional; useful if your browser restricts local files):

```bash
cd cpu-scheduling-advisor
python -m http.server 8000      # or:  npx serve .
# open http://localhost:8000
```

**Run the tests** (needs Node.js 14 or newer):

```bash
node tests/run-tests.js
```

The tests check the simulator against worked examples from Silberschatz and Stallings, then check invariants on 60 random workloads × 9 algorithms × 2 context-switch costs.

---

## Features

| Feature | What it shows |
|---|---|
| **Recommendation panel** | Best algorithm for your goal, its score, a mini Gantt chart, the reasons and the cautions |
| **Workload profile** | Burst variability (coefficient of variation), arrival pattern, priority levels, convoy-effect detection, suggested quantum |
| **Comparison table** | All 9 algorithms ranked, with the best value in each column marked; click a row to open its schedule |
| **Bar charts** | Average waiting, turnaround and response time for every algorithm, on a shared scale |
| **Schedule explorer** | Gantt chart plus a **play/step timeline**: CPU state, ready queue(s), finished and not-yet-arrived processes at every time unit |
| **Time-quantum study** | Round Robin re-run for every quantum from 1 to the longest burst, showing the response-time vs context-switch trade-off |
| **Context-switch cost** | Set a cost per switch and watch it appear in the Gantt chart and the metrics |
| **Presets** | Textbook mix, convoy effect, interactive desktop, starvation demo, priority example, equal-length jobs |
| **Extras** | Random workload generator, input validation, dark theme, responsive layout, print styles |

---

## Algorithms implemented

| Algorithm | Preemptive | Needs burst times | Can starve |
|---|---|---|---|
| First Come, First Served (FCFS) | No | No | No |
| Shortest Job First (SJF) | No | Yes | Yes |
| Shortest Remaining Time First (SRTF) | Yes | Yes | Yes |
| Priority, non-preemptive | No | No | Yes |
| Priority, preemptive | Yes | No | Yes |
| Priority + Aging | Yes | No | No |
| Round Robin (RR) | Yes | No | No |
| Highest Response Ratio Next (HRRN) | No | Yes | No |
| Multilevel Feedback Queue (MLFQ, 3 levels) | Yes | No | Yes |

---

## OS concepts demonstrated

- **Dispatcher vs scheduling policy.** One generic dispatcher loop; each algorithm is a pluggable policy (`add`, `pick`, `shouldPreempt`).
- **Ready queue** (three queues for MLFQ), visible at every tick in the explorer.
- **Preemption**, both by quantum expiry and by a higher-priority or shorter arrival.
- **Context switching** with a configurable overhead.
- **Convoy effect** under FCFS, detected automatically.
- **Starvation**, detected automatically, and **aging** as the fix.
- **Time quantum trade-off** in Round Robin.
- **Burst-time prediction.** SJF, SRTF and HRRN are marked *benchmark only* when burst times are unknown, because a real OS must predict them (exponential averaging).
- **Scheduling criteria:** waiting, turnaround, response time, throughput, CPU utilisation.

---

## How the advisor decides

1. **Simulate** every algorithm on the workload.
2. **Normalise** each metric across the nine algorithms: best = 1, worst = 0.
3. **Weight** the normalised metrics by the chosen goal (for example, *Interactive* puts 50% on average response time). Score = weighted sum × 100.
4. **Penalise** starvation: −6 points for each starved process, capped at 15 and halved for the *Priority* goal.
5. **Feasibility:** if burst times are unknown, SJF, SRTF and HRRN cannot be built, so they are shown as a benchmark and cannot be recommended.
6. **Rank** by score. On a tie, the simpler algorithm wins, since it costs less scheduler overhead.
7. **Explain** the result in plain language: the goal, the key metrics, what in the workload made the difference, and why the runner-up lost.

Full details are in [`docs/PROJECT_REPORT.md`](docs/PROJECT_REPORT.md).

---

## Folder structure

```
cpu-scheduling-advisor/
├── index.html            Page layout
├── css/
│   └── style.css         Styles, light and dark themes
├── js/
│   ├── scheduler.js      Simulation engine: dispatcher + 9 policies + metrics
│   ├── advisor.js        Workload profiling, scoring, explanations, quantum study
│   ├── presets.js        Example workloads
│   ├── charts.js         SVG Gantt, bar and line charts
│   └── app.js            UI wiring, live updates, playback
├── tests/
│   └── run-tests.js      Textbook-verified tests (node tests/run-tests.js)
├── docs/
│   ├── PROJECT_REPORT.md Full project report
│   └── VIVA_QUESTIONS.md Likely viva questions with answers
└── README.md
```

`scheduler.js` and `advisor.js` run unchanged in both the browser and Node, so the code that is tested is the code the website uses.

---

## Conventions

- Time is discrete; all times are whole numbers and burst time ≥ 1.
- A **lower priority number means higher priority**, as in Silberschatz.
- Ties are broken by arrival time, then by input order.
- A context switch is counted whenever the CPU moves to a different process than the one that ran last. The very first dispatch is free.
- CPU utilisation is measured from the first arrival to the last completion.
- Single CPU; no I/O bursts (every process is one CPU burst).

## Possible extensions

- I/O bursts and a blocked/waiting state
- Multiprocessor scheduling with load balancing
- Exponential-averaging burst prediction, used to run a "realistic" SJF
- Linux CFS / EEVDF-style virtual-runtime scheduling
- Export of results to CSV or PDF
