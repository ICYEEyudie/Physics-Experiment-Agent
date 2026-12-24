# Controlled spatial experiments for the revised paper

The offline suite contains 186 simulations. Every trajectory passed its model's independent checks. The suite ran twice from the same settings. The settings, check arrays and reported summaries matched across executions. Individual run IDs are unique.

| Experiment | Design | Simulations |
|---|---|---:|
| Rebound | Restitution 0 to 1 crossed with five x-accelerations from −3 to +3 m/s² | 30 |
| Springs | Six coupling stiffnesses crossed with five second masses | 30 |
| Pendulum | Five release tilts crossed with six ratios to conical launch speed | 30 |
| Incline | Five angles crossed with six lateral launch speeds | 30 |
| Ramp refinement | Ten bisection midpoints for each ramp angle | 50 |
| Output sampling | 5, 10, 20 and 40 ms on each spatial model | 16 |

The ramp refinements start with a bottom exit at 1.2 m/s and a side exit at 1.6 m/s. The reported endpoints stay inside that verified bracket. The final 0.000390625 m/s widths measure the bisection resolution within the simulation.

The verifier challenge reuses the four intact 5 ms traces and applies one change to each of four copies per model. The changes are a duplicate timestamp, a 0.02 m change to one position sample, a 0.05 m/s change to one velocity sample, and a 0.08 SI-unit change to one scalar summary. The verifier accepted all four intact traces and flagged all 16 altered copies. These observations apply to the chosen perturbations and settings.

- `results.json` contains settings, summaries, verification reports, exact brackets and failed check names for each injected defect.
- `verified-traces.json.gz` contains all sampled trajectories, events and verification results. Join by run ID.
- `scripts/spatial-paper-experiments.ts` runs the suite without calling an LLM. From the repository root, source `scripts/local-env.sh` and run `node scripts/spatial-paper-experiments.ts evaluation/spatial/reproduction` to create a fresh archive.
- `scripts/render-spatial-paper.py` generates the manuscript's updated SVGs and result tables from this archive and the saved language evaluations.

The 186 simulations support physics and verification claims. The 40-question challenge remains the basis for spatial NLP response coverage and engineering metrics. Its answer-level correctness awaits blind scoring.

