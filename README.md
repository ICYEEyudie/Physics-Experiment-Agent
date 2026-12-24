# Physics Experiment Agent

C14 NLP course project by Chang Yi. The artifact turns configured physics trials into independently checked trajectories and interactive Three.js scenes.

## Open the lab locally

Install Node 24, then run this command from the repository root. The prebuilt site needs no package installation.

```sh
npm run preview
```

Open [the 3D laboratory](http://127.0.0.1:4174/physics-experiment-agent/). Each experiment includes a study comparison. Edit initial conditions or a parameter, choose Recalculate, and use the timeline to inspect a trial. JSON and CSV exports contain the regenerated run IDs and samples. The comparison manifest records the corresponding archived run IDs.

| Spatial experiment | Curated study comparison |
| --- | --- |
| Fall and rebound | [Horizontal drive](http://127.0.0.1:4174/physics-experiment-agent/?experiment=paper-rebound) |
| Coupled springs | [Coupling stiffness](http://127.0.0.1:4174/physics-experiment-agent/?experiment=paper-springs) |
| Spherical pendulum | [Spatial and planar swings](http://127.0.0.1:4174/physics-experiment-agent/?experiment=paper-pendulum) |
| Incline friction | [Bottom and side exits](http://127.0.0.1:4174/physics-experiment-agent/?experiment=paper-incline) |

The static lab supports simulation, comparison, and independent verification with no inference calls. Live language planning uses the original project’s local backend. The published site works in browsers with WebGL2 support.

## Publish on GitHub Pages

1. Upload the **contents** of this folder to a repository, including the hidden `.github/` folder. Use `main` or run the workflow manually from your release branch.
2. Open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Open **Actions → Deploy lab and paper → Run workflow**. The workflow publishes the checked-in site and compiles the public manuscript with the deployment URL supplied by GitHub. After deployment it checks that the homepage, PDF, and an experiment manifest respond over HTTPS.
4. Use the URL shown under the `github-pages` environment. Add `paper.pdf` to that URL to download the manuscript linked to that deployment.

The prebuilt site supports arbitrary GitHub Pages project paths. No repository name, API credential, or environment secret is needed in the files. The workflow uses GitHub Pages’ built-in deployment permissions. Public access depends on Pages being enabled.

[GitHub Pages workflow setup](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## Verify and rebuild

```sh
npm ci
npm test
npm run verify:physics
npm run build
npx playwright install chromium
npm run test:pages
npm run reproduce:spatial
```

The paper is under [`paper/`](paper/). [`data/heldout-aggregate.json`](data/heldout-aggregate.json) contains the external common-task summaries. Figure 1’s archived ActionPlan, sample trajectories, and verifier records are in [the pendulum evidence file](data/figure1-pendulum.json). [`evaluation/spatial/`](evaluation/spatial/) contains the challenge inputs, reference, scoring guide, and engineering summary. The new challenge still awaits independent answer-level scoring.

[`evaluation/spatial/paper-supplement/`](evaluation/spatial/paper-supplement/) contains the archived local physics outcomes and full compressed sample trajectories. [`data/pages-verification/`](data/pages-verification/) records the local browser acceptance. Third-party notices are under [`third-party/`](third-party/).
