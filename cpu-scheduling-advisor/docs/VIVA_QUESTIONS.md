# Viva preparation: likely questions and answers

## About the project

**1. What does your project do, in one sentence?**
It simulates nine CPU scheduling algorithms on a user's workload, scores them against the system's goal (interactive, batch, priority, fairness or balanced) and recommends the most suitable one, with an explanation.

**2. Why is this an OS project and not just a web project?**
The core is an OS dispatcher simulation. It covers ready queues, preemption, context switching, quantum expiry and multilevel feedback queues, and it detects classic OS phenomena: the convoy effect, starvation and the effect of aging. The website is only the interface used to run and visualise it.

**3. How does your simulator work?**
It is a discrete-time simulation. Each loop iteration is one time unit. The dispatcher admits newly arrived processes, asks the policy whether the running process should be preempted, dispatches a new process if the CPU is free (charging context-switch time if it is a different process), and runs the chosen process for one unit. Every tick is logged, which produces the Gantt chart and the playback.

**4. What is "mechanism vs policy" and where is it in your code?**
The mechanism is *how* the CPU is given to a process (the dispatcher and context switching). The policy is *which* process gets it. In `scheduler.js` the dispatcher loop is generic, and each algorithm is a policy object with `add`, `pick` and `shouldPreempt`. Adding a new algorithm means writing a new policy without touching the dispatcher, which is the same design principle real kernels use.

**5. How did you make sure your results are correct?**
`tests/run-tests.js` reproduces textbook examples. Examples: FCFS average waiting time 17 and SJF 7 from Silberschatz, SRTF 6.5, Priority 8.2, RR q=4 5.67, and the finish times of FCFS, SJF, SRTF, HRRN and RR from Stallings. It also checks invariants on 1,080 random simulations (60 workloads × 9 algorithms × 2 context-switch costs): every process runs exactly its burst, never before it arrives, and the timeline has no gaps.

## Scheduling concepts

**6. Preemptive vs non-preemptive scheduling?**
In non-preemptive scheduling, a process keeps the CPU until it finishes or blocks (FCFS, SJF, Priority-NP, HRRN). In preemptive scheduling, the OS can take the CPU away, either when a quantum expires or when a more urgent process arrives (SRTF, Priority-P, RR, MLFQ).

**7. Define waiting, turnaround and response time.**
Turnaround = completion − arrival. Waiting = turnaround − burst, which is the time spent in the ready queue. Response = first time on the CPU − arrival. Response time matters most for interactive systems.

**8. Why is SJF optimal for average waiting time?**
Moving a short job ahead of a long one reduces the short job's wait by the long job's burst, but increases the long job's wait by only the short job's burst. Any schedule that runs a longer job before a shorter one can be improved by swapping them, so shortest-first minimises the total, and therefore the average, waiting time.

**9. If SJF is optimal, why don't operating systems use it directly?**
The OS doesn't know how long the next CPU burst will be. It has to predict it, usually by exponential averaging: τ(n+1) = α·t(n) + (1 − α)·τ(n). That is why my advisor marks SJF, SRTF and HRRN as "benchmark only" when burst times are unknown.

**10. What is the convoy effect?**
Under FCFS, one long CPU-bound process holds the CPU while many short processes wait behind it, like cars stuck behind a slow truck. Average waiting time rises sharply. My advisor detects it by simulating FCFS and checking whether a long process makes two or more short processes wait.

**11. What is starvation? Which algorithms suffer from it?**
A ready process waits indefinitely because others are always preferred. SJF and SRTF can starve long jobs, priority scheduling can starve low-priority jobs, and the lowest MLFQ queue can starve. FCFS, RR, HRRN and Priority + Aging cannot starve a process.

**12. What is aging and how did you implement it?**
Aging raises the priority of a process the longer it waits. In my implementation, effective priority = base priority − ⌊time waited ÷ aging interval⌋. The "Starvation demo" preset shows the low-priority Report job waiting 24 units under preemptive priority but only 12 with aging.

**13. How does HRRN avoid starvation?**
Response ratio = (waiting + burst) ÷ burst. Short jobs start with a higher ratio, but a long job's ratio keeps growing while it waits, so eventually it has the highest ratio and gets picked.

**14. How do you choose the time quantum in Round Robin?**
If the quantum is too small, the CPU spends a large share of its time context switching. If it is larger than every burst, RR becomes FCFS. A common rule of thumb is that about 80% of CPU bursts should be shorter than the quantum. My project also measures this directly: it re-runs RR for every quantum and plots average times and context switches, so you can see the trade-off.

**15. Explain your MLFQ.**
It has three queues: Q0 is RR with quantum q, Q1 is RR with quantum 2q, and Q2 is FCFS. New processes start in Q0. A process that uses its whole quantum is demoted one level. A process in a higher queue always preempts a lower one. Short and interactive processes therefore finish near the top, and CPU-bound ones sink. It approximates SJF without knowing burst times.

**16. What is a context switch and how do you model its cost?**
Saving the state (registers, program counter and so on) of the running process into its PCB and loading another process's state. It is pure overhead. I count a switch whenever the CPU moves to a different process than the one that ran last, and the user can set its cost in time units. Those units appear as "CS" blocks in the Gantt chart and lower CPU utilisation.

**17. What is the dispatcher latency?**
The time the dispatcher takes to stop one process and start another. In my simulator it equals the context-switch cost setting.

## The advisor

**18. How does the advisor score algorithms?**
For each metric, it normalises values across the nine algorithms so that the best is 1 and the worst is 0. It multiplies these by the goal's weights (for example, Interactive puts 50% on average response time), sums them and scales to 100. Then it subtracts starvation penalties. Algorithms that need unknown burst times can't be recommended. Ties go to the simpler algorithm.

**19. Why min-max normalisation?**
Metrics have different scales: waiting time might be 5 while context switches might be 30. Normalising puts every metric on 0–1, so the goal's weights mean what they say.

**20. Why does the recommendation change when I change the goal?**
Because the algorithms trade metrics against each other. For example, FCFS can have the lowest average waiting time while having the worst response time. The goal decides which metric matters, which is exactly the point the project makes.

**21. What are the limitations?**
Each process has a single CPU burst (no I/O), there is one processor, time is in whole units, MLFQ has fixed parameters, and the goal weights are design choices. All of these are listed as future work in the report.

## Real systems

**22. Which scheduler does Linux use?**
For normal processes Linux used the Completely Fair Scheduler (CFS), which picks the task with the smallest virtual runtime using a red-black tree. Since kernel 6.6 it has been replaced by EEVDF (Earliest Eligible Virtual Deadline First). Real-time tasks use the SCHED_FIFO and SCHED_RR policies.

**23. Which scheduler does Windows use?**
A preemptive, priority-based scheduler with 32 priority levels and a quantum. It boosts the priority of threads that wake from I/O or own the foreground window, which is a form of feedback scheduling similar to MLFQ.

**24. Where is MLFQ used?**
Its ideas underlie the schedulers of many classic and modern systems, including BSD UNIX, Solaris (time-sharing class) and Windows, all of which use multiple priority levels with feedback based on CPU usage.
