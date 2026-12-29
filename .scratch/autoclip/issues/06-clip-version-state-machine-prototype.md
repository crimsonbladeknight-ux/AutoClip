# 06: Clip Version & Revision State Machine Prototype

Type: prototype
Status: open
Blocked by: 05

## Question

Does the **Bounty → Clip → Clip Version → Revision Comment → Approval → Publication** state machine (including deduplication checks, targeted revision vs full re-make branching, and rejection/retry paths) hold up under real edge cases?

Build a throwaway single-file logic prototype (`LOGIC.md`) to walk through multi-version generation, duplicate rejection, comment-driven re-makes, and partial channel publish failures before locking the model into the spec.
