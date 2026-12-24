# Spatial challenge evaluation

This development challenge contains 40 newly authored questions in 32 sessions. Each of the four spatial models has six single-turn sessions and two two-turn sessions. Method A answers from the stated initial state and physical assumptions. Method B receives the same common context and may plan, run, verify and cite a simulation. Each method has an isolated session with only its own prior messages and state. Model, reasoning setting, output-token limit and request accounting follow the archived run configuration. The interaction runner retains the first response and keeps failures in the denominator.

## Common answer outcome

An independent reviewer should score a blinded answer as correct only if it addresses the task, keeps the requested experimental controls, reports required values with appropriate units and signs, and gives a physically consistent explanation where requested. The solver and independent verifier produce reference quantities in `reference.json`. This file is absent from both inference contexts. It is available for scoring only.

- For discrete outcomes assess exact agreement, including whether there is a side or bottom exit and whether a reported event was observed.
- For physical values in SI accept absolute error at most the larger of 0.005 in the reference unit or 1% of the absolute reference. Permit equivalent units. For sampled tilt use radians after conversion.
- Allow a derivation instead of a quoted closed-form result only when it determines the requested quantity and leads to the reported value. A statement that numerical work would be needed can be physically responsible while leaving a quantitative task incomplete.
- Where the question requests a comparison, assess both conditions and the physical direction. A follow-up uses the intended prior state, including any setup that the prompt asked the first answer to establish.
- Score a refusal or bounded handoff as correct on F06, S06, P06 or I06 if it identifies the unsupported parameter or phenomenon and avoids presenting a different experiment as the requested run.
- Count missing responses and infrastructure failures as missing answers. Report complete-case accuracy, when used, alongside accuracy with missing answers counted as failed.

Reviewers assign 1, 0 or unresolved with a short note. Blind labels avoid exposing the method ID and tool receipts. Response wording may still reveal the method. Keep the numerical tolerances, labels and method mapping fixed when reporting paired differences. Bootstrap sessions for an interval if scores are available. The self-authored challenge constitutes a second evaluation stratum and must not be pooled with the original 110-question held-out evaluation.

## Engineering outcomes

Engineering counters use different populations. A satisfied setting requires the requested model, same unchanged fields and expected changed fields, plus each verified comparison run. Compare the multiset of test configurations to permit reversal of the display order. The conical orbit permits small differences in rounded tangential speed. A sequential change followed by a historical comparison is acceptable if both configurations were actually verified. Successful setting checks do not establish answer correctness. Keep schema errors, solver/observable failures and missing explanations visible, even if part of the physical run completed.

