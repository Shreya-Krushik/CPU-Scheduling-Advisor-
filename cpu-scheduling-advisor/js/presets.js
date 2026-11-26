/**
 * presets.js
 * Example workloads, each chosen to demonstrate one OS scheduling idea.
 * A preset can also suggest settings (goal, quantum, context switch time).
 */
(function (root) {
  'use strict';

  const P = (pid, arrival, burst, priority) => ({ pid, arrival, burst, priority });

  const PRESETS = [
    {
      id: 'stallings',
      name: 'Textbook mix',
      note: 'Arrival and burst times from Stallings’ standard five-process example, with priorities added.',
      settings: { goal: 'interactive', quantum: 2, contextSwitch: 0 },
      processes: [P('A', 0, 3, 3), P('B', 2, 6, 1), P('C', 4, 4, 2), P('D', 6, 5, 2), P('E', 8, 2, 3)],
    },
    {
      id: 'convoy',
      name: 'Convoy effect',
      note: 'One long CPU-bound job arrives first and short jobs pile up behind it.',
      settings: { goal: 'batch', quantum: 3, contextSwitch: 0 },
      processes: [P('P1', 0, 24, 2), P('P2', 1, 3, 2), P('P3', 2, 3, 2), P('P4', 3, 2, 2), P('P5', 4, 4, 2)],
    },
    {
      id: 'interactive',
      name: 'Interactive desktop',
      note: 'Short, frequent interactive bursts mixed with two CPU-heavy background jobs, all at equal priority.',
      settings: { goal: 'interactive', quantum: 3, contextSwitch: 1 },
      processes: [
        P('Compile', 0, 14, 2), P('Editor', 1, 2, 2), P('Shell', 3, 1, 2), P('Browser', 4, 4, 2),
        P('Backup', 5, 12, 2), P('Music', 7, 2, 2), P('Chat', 9, 1, 2),
      ],
    },
    {
      id: 'starvation',
      name: 'Starvation demo',
      note: 'A stream of high-priority work keeps the low-priority Report job waiting. Open Priority-P, then Priority+Aging, in the explorer to compare.',
      settings: { goal: 'priority', quantum: 2, contextSwitch: 0, agingInterval: 3 },
      processes: [
        P('Report', 0, 5, 4), P('H1', 0, 3, 1), P('H2', 2, 3, 1), P('H3', 5, 3, 1), P('H4', 8, 3, 1),
        P('H5', 11, 3, 1), P('H6', 14, 3, 1), P('H7', 17, 3, 1), P('H8', 20, 3, 1),
      ],
    },
    {
      id: 'priority',
      name: 'Priority example (Silberschatz)',
      note: 'All arrive at time 0 with different priorities.',
      settings: { goal: 'priority', quantum: 2, contextSwitch: 0 },
      processes: [P('P1', 0, 10, 3), P('P2', 0, 1, 1), P('P3', 0, 2, 4), P('P4', 0, 1, 5), P('P5', 0, 5, 2)],
    },
    {
      id: 'equal',
      name: 'Equal-length jobs',
      note: 'Bursts are all about the same size, so clever reordering gains little and overhead dominates.',
      settings: { goal: 'batch', quantum: 2, contextSwitch: 1 },
      processes: [P('J1', 0, 5, 2), P('J2', 1, 5, 2), P('J3', 2, 6, 2), P('J4', 3, 5, 2), P('J5', 4, 6, 2)],
    },
  ];

  function randomWorkload() {
    const n = 5 + Math.floor(Math.random() * 4);
    const r = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
    return Array.from({ length: n }, (_, i) => P(`P${i + 1}`, i === 0 ? 0 : r(0, 12), r(1, 12), r(0, 4)));
  }

  root.CSA = Object.assign(root.CSA || {}, { PRESETS, randomWorkload });
})(window);
