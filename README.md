# Road Bridge Static Load Effects, 2D

Web version of `Main_gui.m` and `BeamStat2D.m` in BeamStat_road: influence lines of a multi-span
2D Bernoulli-Euler beam, and the load effects of the type vehicles of TRVINFRA-00331 Bilaga 1 and
Load Models 1 and 2 of EN 1991-2:2024, and (version 2) a special vehicle U, a heavy transport of
TRVINFRA-00331 chapter 17, with its equivalent A/B per type vehicle. Plain JavaScript, no libraries
and no build step.

| File | Content |
|---|---|
| `index.html` | layout, as the MATLAB figure (`matlab/ver2`), 560 x 926 px: input and results in tabs |
| `app.js` | GUI: input, load model tick boxes, plots, Run/Cancel, Reset, Export, Print |
| `beamstat2d.js` | solver, port of BeamStat2D.m |
| `solver.worker.js` | Web Worker, one load model per job, or the influence lines |
| `plot.js` | SVG plots and a LaTeX subset for the labels |
| `xlsx.js` | Excel writer |

The analysis of three or more new load models runs in Web Workers (up to 8, one less than the
processors of the computer). Fewer models, and a page opened from `file://`, run in the page.
From 400 elements the influence lines run in a worker of their own, with the progress bar and
Cancel, so that the page stays live.

Print opens the browser's print preview: choose Save as PDF. The date and the page numbers
"N (M)" need Chrome or Edge 131 or newer.

When a file changes, raise `?v=` in `index.html`, `app.js` (VER) and
`solver.worker.js`, and "Last modified" in `index.html`.

## Version 2 (2026-12-03)

Port of `matlab/ver2`: the tab Special vehicle (P_U, s_U, v_U, q_U, a_U, its tick box and sketch);
D of U by (17-1) with 8(v_U - 10), not the 80 printed in TRVINFRA-00331 v3.0; the tabs Result table
(peak values, largest bold red) and Load effect (equivalent A/B at the critical sections of U, lowest
bold red and shaded; `BS.equivAB`, run in the page after the load effects); Export sheet EquivalentAB;
the report with the U items, and in the full report the A/B table and U on pages of their own, U
first. BK4 by default. Every input box shown and checked; a tab with an error in red.
In s_U a series a:s:b means axles at a to b, s apart, so its spacings: 4:4:16 = four axles 4 m
apart (`parseGaps`; `2026-12-03b`). v_U below 10 km/h becomes 0 (D = 0 there by (17-1)), above
120 km/h 120, in the box too (`2026-12-03c`). Result table and Load effect more compact (rows 16 px,
narrower columns), Phi and the speeds of the Load effect below its table (`2026-12-04a`). The Load effect
opens with the title "Special vehicle U: equivalent A/B of the type vehicles a to o" (`2026-12-04b`).
The Phi text above the model removed (Phi is in the tables), the Model block 20 px lower, figure
926 px; the peaks of both tables bold red (`2026-12-04c`). Ticking U also ticks the type vehicles
a to o; unticking U leaves them (`2026-12-04d`). The report no longer mentions the misprint 80 in
(17-1) of v3.0 (`2026-12-04e`). Report "Results table" with U ticked: the layout of the full report up
to the page of U (results, the equivalent A/B on a page of its own, then U with its load model,
dynamic factor and critical sections); the pages of the other load models left out. Without U
unchanged: the critical sections of the governing load model (`2026-12-04g`, replacing
`2026-12-04f`, which put the load model of U below table 3).

## Disclaimer

This software is provided for research, education and preliminary assessment. It is provided "as is", without warranty of any kind, express or implied, including but not limited to accuracy, completeness, or fitness for a particular purpose.

The results have not been independently certified and do not replace the verification required by the applicable codes, regulations and infrastructure manager requirements. The user is responsible for checking that the method, the load models, the input and the assumptions suit the case at hand, and for verifying the results independently before using them in design, assessment or any other decision. Load models and dynamic factors are implemented as interpreted by the author and may differ from, or become out of date compared with, the current versions of the standards.

The author accepts no liability for any loss, damage or other consequence arising from the use of this software or its results.

Andreas Andersson, 2026-11-09 (assisted by Claude)
