# Rubik's Cube solver

A Kociemba two-phase solver for the 3×3×3 cube, written from scratch for
[make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

`main.ts` (Node 22, no dependencies) reads the ten cubes of a set from
`/input/<id>/cube.txt` and writes a solution for each to
`/output/<id>/solution.txt`, in the half-turn metric.

How it works:

- Cubie model with Kociemba coordinates (corner/edge twist, flip, slice,
  URF-to-DLF, UR-to-DF), all move tables and pruning tables generated at
  runtime (including a combined twist+flip phase-1 pruning table).
- Two-phase search (phase 1 into the `<U, D, R2, F2, L2, B2>` subgroup, then
  phase 2 inside it), enumerating phase-1 depths in order and taking the
  shortest phase-2 completion per leaf.
- Deterministic by construction: the search is cut off by a node budget
  (30M nodes per cube), never by the clock, so two runs write identical bytes.

Practice-set score (kit scorer): **672,250 / 1,000,000** — the house
two-phase baseline scores 585,405 on the same set.

## License

MIT — see `LICENSE`.
