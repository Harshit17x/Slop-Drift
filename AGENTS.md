# Slop Drift: house rules

- Plain JavaScript ES modules, 2-space indent, semicolons, single quotes, named exports.
- Private methods start with `_`. Module constants are UPPER_SNAKE.
- Units are SI. Angles in degrees end in `Deg`. The car faces -Z, right is +X, up is +Y.
- Shared tuning lives in `src/vehicle/tuning.js`, per-car values in `src/vehicle/cars.js`. No magic numbers in logic.
- Comments say why, in plain sentences.
- The physics step is deterministic: no `Math.random`, no clock, no new objects per step.
- Do not add runtime dependencies, upgrade Three.js or bring in a physics engine.
- Do not change `server/`, saves, ads or analytics.
- Never loosen, skip or delete a test just to make it pass.
- Existing car models are not the visual standard for new ones. New cars aim for real-car realism.
- No real manufacturer names, badges or logos.
- Commit locally. Do not push, deploy or publish unless the owner asks.
