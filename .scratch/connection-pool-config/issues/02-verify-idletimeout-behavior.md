# 02: Settle what the idle timeout actually does

**What to build:** A recorded, empirical answer to a documentation contradiction that blocks honest
user-facing wording. Bun's documentation says `idleTimeout` closes idle connections after N seconds;
Bun's shipped type declarations say it is the maximum time to wait for a connection to become
available. Different behaviors, and our research note flagged the disagreement.

The answer decides how the option is described in the README, the config example, and the glossary,
and what an integration test may claim. Until it is settled, docs must not describe the behavior and
tests may only assert that the value is passed through.

**Blocked by:** None (can start immediately). Parallel to the other tickets — it needs no pg-mcp code,
only a throwaway script and a live PostgreSQL.

**Status:** resolved

- [x] A throwaway prototype (not part of the shipped surface) drives a real PostgreSQL and observes
      which behavior actually occurs: are idle connections closed once the timeout elapses, or does
      the value bound how long a caller waits for a connection from an exhausted pool?
- [x] The experiment distinguishes the two hypotheses unambiguously, including what is observed at a
      timeout of zero versus a small positive value.
- [x] Findings are appended to the research note under an answer heading: runtime version, method,
      observation, conclusion, with the contradicting primary sources cited.
- [x] A recommendation records the exact sentence the documentation may safely use.
- [x] If the behavior cannot be pinned down, say so plainly and recommend documenting only the
      pass-through rather than guessing.

## Answer

**Bun's documentation is right; its shipped type declaration is wrong.** `idleTimeout` closes idle
connections after N seconds. It does not bound how long a caller waits for a connection.

Findings, method, and the exact documentation sentence are recorded in
`docs/research/bun-sql-connection-url-pool-params.md` under
[§7 Answer](../../../docs/research/bun-sql-connection-url-pool-params.md) — Bun 1.4.4
(`38afee6c8`) against `postgres:16-alpine`, throwaway scripts, not shipped code.

Summary of the two experiments:

- **Idle eviction (hypothesis A, confirmed).** A `max: 2` client that ran one query and then went
  quiet lost both server backends between 1503 ms and 2004 ms with `idleTimeout: 2`, reproducibly
  across runs. With `idleTimeout: 0` — and with the option unset, the documented default — the same
  connections survived the whole 6.5 s observation. The unit is seconds.
- **Wait bounding (hypothesis B, refuted).** With `max: 1`, a holder occupying the only connection
  for four seconds and a caller waiting for one: with `idleTimeout: 1` the caller **succeeded after
  4121 ms**, i.e. it queued the holder's full duration rather than being cut off at one second. The
  backend count never exceeded one, so the pool queued correctly — the value simply did not bound the
  wait.

One honest gap: this settles what `idleTimeout` is *not*, but nothing here establishes what *does*
bound a caller's wait on an exhausted pool. `connectionTimeout` is documented as bounding connection
*establishment*, a different moment. Documentation must not claim otherwise.

Consequence for ticket 09: the option may now be described by behavior, and an integration test may
assert idle eviction rather than pass-through only.
