# CPU Scheduling Advisor

**Operating Systems Project Report**

| | |
|---|---|
| Student name | _your name_ |
| Roll number | _your roll number_ |
| Course | Operating Systems |
| Department | Computer Science & Engineering |
| Submitted to | _guide / faculty name_ |
| Date | _date_ |

---

## Abstract

Choosing a CPU scheduling algorithm is a trade-off. An algorithm that minimises average waiting time can starve long jobs. One that gives fast response wastes time on context switches. One that respects priorities can leave unimportant work waiting forever. Textbooks teach each algorithm in isolation, but a system designer needs to know *which* algorithm suits *their* workload and goals.

This project is a web-based **CPU Scheduling Advisor**. It simulates nine scheduling algorithms (FCFS, SJF, SRTF, non-preemptive and preemptive Priority, Priority with Aging, Round Robin, HRRN and a three-level Multilevel Feedback Queue) on a user-defined workload using a discrete-time dispatcher. It computes the standard scheduling metrics and scores each algorithm against a chosen system goal. It then recommends the most suitable algorithm with a plain-language explanation. The tool also detects the convoy effect and starvation, models context-switch overhead, and studies how the Round Robin time quantum affects performance. The simulator was validated against worked examples from Silberschatz and Stallings.

---

## 1. Introduction

The CPU scheduler is the part of the operating system that decides which ready process runs next. Because the CPU is the most contended resource in a multiprogrammed system, this decision directly determines throughput, responsiveness and fairness.

There is no single best scheduling algorithm:

- **Batch systems** care about throughput and turnaround time.
- **Interactive systems** care about response time.
- **Priority-driven systems** must serve important work first.
- **Every system** must avoid starving any process.

The best choice depends on the *workload* (how long the bursts are, how much they vary, when processes arrive, whether priorities differ) and on the *goal*. This project turns that judgement into a tool.

## 2. Problem statement

Given a set of processes, each with an arrival time, CPU burst time and priority, and a system goal, determine which CPU scheduling algorithm performs best, quantify how much better it is than the alternatives, and explain the reasons in terms of operating-system concepts.

## 3. Objectives

1. Implement nine CPU scheduling algorithms on one common, verifiable simulation engine.
2. Compute the standard scheduling criteria for each: waiting, turnaround and response time, CPU utilisation, throughput and context switches.
3. Model context-switch overhead and time-quantum effects realistically.
4. Build a recommendation engine that scores the algorithms against a user-selected goal and explains its choice.
5. Detect and report the convoy effect and starvation automatically.
6. Visualise schedules with Gantt charts and a tick-by-tick replay of the ready queue.
7. Validate the implementation against standard textbook examples.

---

## 4. Background

### 4.1 Scheduling criteria

| Metric | Formula | Want |
|---|---|---|
| Completion time (CT) | time the process finishes | — |
| Turnaround time (TAT) | CT − arrival time | low |
| Waiting time (WT) | TAT − burst time | low |
| Response time (RT) | first time on CPU − arrival time | low |
| Normalised turnaround | TAT ÷ burst time | low (1 is ideal) |
| CPU utilisation | useful CPU time ÷ (last completion − first arrival) | high |
| Throughput | processes ÷ (last completion − first arrival) | high |

### 4.2 Algorithms

**First Come, First Served (FCFS).** Processes run in arrival order until they finish. It is non-preemptive and simple. Its weakness is the **convoy effect**: one long process delays every short process behind it.

**Shortest Job First (SJF).** The ready process with the smallest burst runs next. It is provably optimal for average waiting time among non-preemptive schedulers. It needs burst lengths in advance, and long jobs can starve.

**Shortest Remaining Time First (SRTF).** This is preemptive SJF. If a new process has less remaining time than the running one, it takes the CPU. It gives the lowest average waiting time of all, but it has the same knowledge and starvation problems as SJF.

**Priority scheduling.** The highest-priority process (lowest number) runs next, either non-preemptively or preemptively. Low-priority processes can wait indefinitely.

**Priority with Aging.** The effective priority of a waiting process improves by one level for every *aging interval* it has waited:

> effective priority = base priority − ⌊ time waited ÷ aging interval ⌋

This guarantees every process eventually runs.

**Round Robin (RR).** Each process runs for at most one *time quantum q* and then goes to the back of the FIFO ready queue. Response time is bounded by roughly (n − 1) × q. If q is too small, context switches dominate. If q is too large, RR degenerates to FCFS.

**Highest Response Ratio Next (HRRN).** This is non-preemptive. It picks the process with the highest response ratio:

> response ratio = (waiting time + burst time) ÷ burst time

Short jobs are favoured, but a long job's ratio grows as it waits, so nobody starves.

**Multilevel Feedback Queue (MLFQ).** This project uses three queues: Q0 is Round Robin with quantum q, Q1 is Round Robin with quantum 2q, and Q2 is FCFS. New processes enter Q0. A process that uses its full quantum is demoted one level. A higher queue always preempts a lower one. MLFQ approximates SJF without knowing burst times, because CPU-hungry processes sink and short ones finish near the top.

### 4.3 Burst-time prediction

SJF, SRTF and HRRN need the length of the next CPU burst, which a real OS cannot know. It is usually predicted by exponential averaging of previous bursts:

> τ(n+1) = α · t(n) + (1 − α) · τ(n),  0 ≤ α ≤ 1

When the user says burst times are unknown, the advisor therefore treats these three algorithms as a **theoretical benchmark**: they are shown for comparison but never recommended.

---

## 5. System design

### 5.1 Architecture

```
 ┌───────────────────────────── Browser ──────────────────────────────┐
 │                                                                    │
 │  index.html + style.css                                            │
 │        │                                                           │
 │        ▼                                                           │
 │   app.js  ── reads inputs, validates, renders, playback ──┐        │
 │        │                                                  │        │
 │        ▼                                                  ▼        │
 │   advisor.js                                         charts.js     │
 │   • workload profile                                 • Gantt       │
 │   • goal-weighted scoring                            • bars        │
 │   • starvation / convoy detection                    • lines       │
 │   • explanations                                                   │
 │   • quantum study                                                  │
 │        │                                                           │
 │        ▼                                                           │
 │   scheduler.js                                                     │
 │   • dispatcher loop (discrete time)                                │
 │   • 9 policies (pluggable)                                         │
 │   • metrics                                                        │
 └────────────────────────────────────────────────────────────────────┘
          ▲
          │ same files, loaded by Node
 tests/run-tests.js
```

### 5.2 Mechanism vs policy

Real kernels separate the **mechanism** of scheduling (the dispatcher, which performs context switches and runs the chosen process) from the **policy** (which process to choose). The simulator follows the same split. The dispatcher loop knows nothing about any specific algorithm. Each algorithm is a policy object with four operations:

| Operation | Meaning |
|---|---|
| `add(p, reason)` | Put a process into the ready queue. `reason` is `arrive`, `quantum` or `preempt`, which MLFQ uses to promote or demote. |
| `pick(t)` | Remove and return the next process to run. |
| `shouldPreempt(running, t, slice)` | Should the running process lose the CPU now? |
| `snapshot(t)` | The ready queue(s), for visualisation. |

FCFS, SJF, SRTF, both Priority variants, Priority + Aging and HRRN share one *keyed policy*. Each provides only a key function; for example, SRTF's key is `[remaining, arrival, index]`. Round Robin and MLFQ have their own queue structures.

### 5.3 The dispatcher loop

```
t = 0
while some process is unfinished:
    admit every process with arrival ≤ t into the ready queue

    if a process is running and policy.shouldPreempt(running):
        policy.add(running, reason)            # back to the ready queue
        running = none

    if no process is running:
        if ready queue empty:
            record IDLE; t = t + 1; continue
        next = policy.pick(t)
        if next ≠ last process that ran (and this isn't the first dispatch):
            count a context switch
            repeat contextSwitchCost times:
                record CS; t = t + 1; admit arrivals
        running = next
        if first time on CPU: record response

    record running; running.remaining -= 1; t = t + 1
    if running.remaining == 0: record completion; running = none
```

Each tick records what the CPU did and a snapshot of the ready queue. Consecutive identical ticks are merged into Gantt chart segments. The per-tick log drives the explorer's playback.

**Ordering detail (Round Robin).** If a process's quantum expires at the same instant a new process arrives, the new arrival is admitted first and the preempted process goes behind it. This is the convention used in Silberschatz and Stallings.

### 5.4 Modules

| File | Responsibility |
|---|---|
| `js/scheduler.js` | Dispatcher, nine policies, metrics, input validation |
| `js/advisor.js` | Workload profile, scoring, starvation detection, explanations, quantum study |
| `js/charts.js` | SVG Gantt chart, bar small multiples, line charts with hover |
| `js/presets.js` | Example workloads |
| `js/app.js` | User interface, live updates, playback |
| `tests/run-tests.js` | Automated tests |

---

## 6. The advisor

### 6.1 Workload profile

| Property | How it is computed | Why it matters |
|---|---|---|
| Burst variability | coefficient of variation (CV) = σ ÷ μ of burst times. Low < 0.35 ≤ moderate < 0.75 ≤ high | High CV means shortest-job-first ordering saves a lot of waiting |
| Arrival pattern | all equal vs staggered | Preemption only matters when arrivals are staggered |
| Priority levels | number of distinct priorities | With one level, priority scheduling = FCFS |
| Convoy effect | Under FCFS, a process with burst ≥ 2 × median that makes ≥ 2 short processes (burst ≤ median) wait for it | Explains why FCFS loses |
| Suggested quantum | 80th-percentile burst (rule of thumb: about 80% of bursts should fit in one quantum) | Starting point for RR |

### 6.2 Goals and weights

Every goal is a set of weights over metrics. In every case lower is better.

| Goal | Weights |
|---|---|
| Balanced | avg WT 25%, avg TAT 20%, avg RT 20%, max WT 15%, std-dev of WT 10%, context switches 10% |
| Interactive | avg RT 50%, max WT 15%, avg TAT 15%, std-dev of WT 10%, context switches 10% |
| Batch | avg TAT 45%, avg WT 35%, context switches 20% |
| Priority-critical | priority-weighted WT 60%, avg WT 15%, max WT 10%, context switches 15% |
| Fairness | max normalised TAT 30%, std-dev of WT 25%, max WT 25%, avg WT 10%, context switches 10% |

Priority-weighted waiting time gives each process a weight of (max priority number − its priority + 1), so the most important processes count the most.

### 6.3 Scoring

For each metric *k*, values are min-max normalised across all nine algorithms:

> norm(k, a) = (worst_k − value_k(a)) ÷ (worst_k − best_k), which equals 1 if all algorithms are equal

> score(a) = 100 × Σ weight_k × norm(k, a) − penalties(a)

The score is relative. 100 means the algorithm was the best of all nine on every metric the goal weighs.

### 6.4 Practical constraints

- **Feasibility.** If burst times are unknown, SJF, SRTF and HRRN are marked *benchmark only* and cannot be recommended. If one of them would have scored higher, the explanation says so.
- **Starvation.** For algorithms that allow starvation (SJF, SRTF, both Priority variants, MLFQ), a process is flagged as starved when its waiting time is at least max(2 × the algorithm's average WT, 2 × mean burst) **and** it was overtaken by a process that arrived later. The penalty is 6 points per starved process, capped at 15, and halved for the Priority goal, where delaying low-priority work is partly intended.
- **Tie-break.** When scores tie, the simpler algorithm wins, because it has lower scheduler overhead. Complexity ranks are FCFS 1, SJF 2, Priority 2, RR 3, HRRN 3, Priority-P 3, SRTF 4, Priority + Aging 4, MLFQ 5.

### 6.5 Explanation

The explanation is generated from the data and covers:

1. which metrics the goal weighs most,
2. how the winner does on the top two metrics compared with the alternatives and with FCFS,
3. what in the workload made the difference (variability, convoy effect, time slicing, priority separation, aging),
4. why the runner-up lost: a penalty, the metric where it fell furthest behind, or a tie broken by simplicity.

Cautions are added for burst-time prediction, starved processes, MLFQ's lowest-queue starvation, a poorly chosen quantum and context-switch overhead above 15% of the schedule.

### 6.6 Time-quantum study

Round Robin is re-run for every quantum from 1 to the longest burst. Each run is scored with the same goal weights to find the best quantum. The user's quantum is then judged:

- **Too large:** q ≥ longest burst, so RR is exactly FCFS.
- **Good:** within 5 points of the best quantum.
- **Too small or too large:** otherwise, with the concrete change in context switches or response time.

---

## 7. Implementation

- **Language and platform:** HTML5, CSS3 and vanilla JavaScript (ES2017). No frameworks and no build step. The site runs offline from `index.html`.
- **Same code in browser and Node:** `scheduler.js` and `advisor.js` use a small wrapper that exports to `window.CSA` in the browser and to `module.exports` in Node, so the tests exercise the exact code the website runs.
- **Charts:** hand-written SVG. Colours use a colour-blind-checked categorical palette with separate light- and dark-theme steps. Process identity is never shown by colour alone; every Gantt block is labelled.
- **Live updates:** every input change re-runs the advisor after 250 ms. Running all nine algorithms plus the quantum sweep takes a few milliseconds for typical workloads.
- **Validation:** process IDs must be unique, times must be whole numbers, burst ≥ 1, and the quantum and aging interval must be ≥ 1. Invalid cells are highlighted and explained.

---

## 8. Testing and validation

`node tests/run-tests.js` runs 23 checks.

| Test | Source | Expected | Result |
|---|---|---|---|
| FCFS, P1=24, P2=3, P3=3 | Silberschatz | WT 0, 24, 27; avg 17 | Pass |
| SJF, bursts 6, 8, 7, 3 | Silberschatz | avg WT 7 | Pass |
| SRTF, (0,8) (1,4) (2,9) (3,5) | Silberschatz | avg WT 6.5 | Pass |
| Priority NP, 5 processes | Silberschatz | avg WT 8.2 | Pass |
| RR q=4, 24/3/3 | Silberschatz | avg WT 5.67 | Pass |
| FCFS, SJF, SRTF, HRRN, RR q=4 on A–E | Stallings | finish times as in the book | Pass |
| Context switch cost 1 | hand-computed | WT 0, 25, 29; 2 switches | Pass |
| RR, single process | hand-computed | 0 switches | Pass |
| Preemptive priority starvation | hand-computed | low-priority waits 24 | Pass |
| Aging reduces that wait | property | wait < 24 | Pass |
| MLFQ demotion | hand-computed | long job ends in Q2 | Pass |
| 60 random workloads × 9 algorithms × 2 CS costs | invariants | every process gets exactly its burst, never before arrival; one tick per time unit | Pass |
| Advisor picks SJF/SRTF for batch with known bursts | property | — | Pass |
| Advisor picks RR/MLFQ for interactive | property | — | Pass |
| Suggested quantum, convoy detection | hand-computed | — | Pass |

---

## 9. Sample result

**Workload.** This uses the arrival and burst times of Stallings' five-process example, with priorities added.

| Process | Arrival | Burst | Priority |
|---|---|---|---|
| A | 0 | 3 | 3 |
| B | 2 | 6 | 1 |
| C | 4 | 4 | 2 |
| D | 6 | 5 | 2 |
| E | 8 | 2 | 3 |

**Settings.** Goal: Interactive. Quantum 2. Context switch cost 0. Burst times unknown.

| Rank | Algorithm | Score | Avg WT | Avg TAT | Avg RT | Max WT | Context switches |
|---|---|---|---|---|---|---|---|
| 1 | Multilevel Feedback Queue | 75.7 | 6.60 | 10.60 | 0.00 | 9 | 8 |
| 2 | Round Robin | 59.4 | 6.00 | 10.00 | 1.80 | 9 | 9 |
| 3 | First Come, First Served | 37.7 | 4.60 | 8.60 | 4.60 | 10 | 4 |
| 4 | Priority (non-preemptive) | 37.7 | 4.60 | 8.60 | 4.60 | 10 | 4 |
| 5 | Priority + Aging | 35.8 | 5.60 | 9.60 | 4.40 | 10 | 5 |
| 6 | Priority (preemptive) | 8.5 | 7.00 | 11.00 | 4.00 | 15 | 5 |
| – | SRTF (benchmark) | 65.0 | 3.20 | 7.20 | 2.00 | 9 | 5 |
| – | HRRN (benchmark) | 51.2 | 4.00 | 8.00 | 4.00 | 9 | 4 |
| – | SJF (benchmark) | 49.3 | 3.60 | 7.60 | 3.60 | 9 | 4 |

**Recommended schedule (MLFQ):**

```
| A Q0 | B Q0 | C Q0 | D Q0 | E Q0 | A Q1 | B Q1   | C Q1 | D Q1  |
0      2      4      6      8      10     11       15     17      20
```

**Advisor's reasoning, summarised:**

- MLFQ has the lowest average response time of the six algorithms that work without knowing burst times: 0, against 4.60 under FCFS.
- Every process gets the CPU the moment it arrives, because each arrival lands in the top queue.
- MLFQ learns which processes are CPU-hungry and demotes them, without needing burst times.
- The runner-up, Round Robin, has a higher average response time (1.80).
- Caution: processes in the lowest queue can starve if the upper queues stay busy, so real systems add a periodic priority boost.

Note the trade-off: FCFS has *lower* average waiting time (4.60 against 6.60), but the interactive goal values response time far more. With the *Batch* goal, the recommendation changes.

---

## 10. Limitations

- One CPU burst per process; no I/O bursts or blocked state.
- Single processor.
- Integer time; the context-switch cost is a whole number of time units.
- MLFQ has fixed parameters (three levels, quanta q and 2q) and no periodic priority boost.
- Goal weights are design choices. They are documented and easy to change in `advisor.js`.

## 11. Future scope

- Alternating CPU and I/O bursts with a waiting state.
- Multiprocessor scheduling: per-CPU run queues, load balancing, processor affinity.
- Exponential-averaging burst prediction so that a realistic SJF can be recommended.
- Linux CFS/EEVDF-style fair scheduling based on virtual runtime.
- Real-time algorithms (Rate Monotonic, Earliest Deadline First) with deadline-miss analysis.
- Exporting the comparison to CSV or PDF.

## 12. Conclusion

The CPU Scheduling Advisor shows that the "best" scheduling algorithm depends on both the workload and the goal. Building all nine algorithms on one dispatcher, with policy separated from mechanism, made them directly comparable and testable against textbook results. The advisor turns the comparison into a recommendation with reasons, and the explorer makes the abstract ideas visible tick by tick: ready queues, preemption, context switches, the convoy effect, starvation and aging.

## References

1. A. Silberschatz, P. B. Galvin, G. Gagne. *Operating System Concepts*, 10th ed., Wiley. Chapter 5: CPU Scheduling.
2. W. Stallings. *Operating Systems: Internals and Design Principles*, 9th ed., Pearson. Chapter 9: Uniprocessor Scheduling.
3. A. S. Tanenbaum, H. Bos. *Modern Operating Systems*, 4th ed., Pearson. Chapter 2.4: Scheduling.
4. R. H. Arpaci-Dusseau, A. C. Arpaci-Dusseau. *Operating Systems: Three Easy Pieces*. Chapters 7–9: Scheduling, MLFQ, Proportional Share.
