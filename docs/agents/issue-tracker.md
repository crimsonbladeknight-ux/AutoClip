# Issue tracker: Local Markdown

Issues, specs, and wayfinder maps for this repo live as markdown files in `.scratch/`.

## Conventions

- One effort/feature per directory: `.scratch/<effort>/`
- Wayfinder map: `.scratch/<effort>/map.md`
- Child tickets: `.scratch/<effort>/issues/<NN>-<slug>.md`, numbered from `01`
- Spec: `.scratch/<effort>/spec.md`
- `Type:` records wayfinder ticket type (`research` / `prototype` / `grilling` / `task`)
- `Status:` records `open` / `claimed` / `resolved` (or triage roles for implementation tickets)
- `Blocked by:` lists blocking ticket numbers, or `None`
- Resolution answers append under `## Answer`
