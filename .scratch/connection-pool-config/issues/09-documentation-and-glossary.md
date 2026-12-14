# 09: Documentation, config example, and glossary

**What to build:** An operator who never reads the ADR can discover, use, and not misconfigure this
feature. The README and the example configuration document the `pool` block, all five options with
their units and defaults, the precedence chain in plain words, and the restart requirement. The
milliseconds-versus-seconds split inside a single entry is called out where it will be hit, not buried.

Domain vocabulary joins the project glossary so later work and later contributors talk about pooling
consistently.

Documentation accuracy depends on ticket 02: the idle timeout must be described as it actually behaves,
not as one contradictory source claims.

**Blocked by:** 02 (Settle what the idle timeout actually does), 07 (Fail fast naming the source), and
08 (Effective pool values in the tool surface) — wording, error behavior, and the tool surface must be
settled before they are documented.

**Status:** ready-for-agent

- [ ] The README documents the `pool` block with every option, its unit, its default, and what it
      does, plus the precedence chain and the fact that each option falls back independently.
- [ ] The example configuration shows a `pool` block, and the seconds-versus-milliseconds difference
      against the existing `ttl` field is stated explicitly where an operator will read it.
- [ ] The connection-URL form is documented with its strict snake_case spelling and seconds unit, and
      warns that a mis-cased key is sent to the server rather than rejected locally.
- [ ] The restart requirement is stated where operators will look for it, including that the tools
      reflect it.
- [ ] The idle timeout is described using the wording settled by ticket 02; no behavior is asserted that
      ticket 02 did not confirm.
- [ ] The domain glossary defines the pooling vocabulary this feature introduces.
- [ ] Documentation examples were actually run, not merely written: the example configuration loads and
      a URL-parameter example resolves as described.
