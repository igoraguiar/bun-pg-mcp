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

**Status:** ready-for-agent

- [ ] A throwaway prototype (not part of the shipped surface) drives a real PostgreSQL and observes
      which behavior actually occurs: are idle connections closed once the timeout elapses, or does
      the value bound how long a caller waits for a connection from an exhausted pool?
- [ ] The experiment distinguishes the two hypotheses unambiguously, including what is observed at a
      timeout of zero versus a small positive value.
- [ ] Findings are appended to the research note under an answer heading: runtime version, method,
      observation, conclusion, with the contradicting primary sources cited.
- [ ] A recommendation records the exact sentence the documentation may safely use.
- [ ] If the behavior cannot be pinned down, say so plainly and recommend documenting only the
      pass-through rather than guessing.
