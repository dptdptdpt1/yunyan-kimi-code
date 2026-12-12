---
"kimi-code-app": patch
"@moonshot-ai/agent-core-v2": patch
---

Polish Work dashboards: show a generating card while a board request runs and a failure card only when it fails, create a new board when generating from the built-in onboarding board, keep legacy widgets mounted on refresh, follow the dark theme, truncate long board names, shrink the drag handle so widget tops stay clickable, start new boards with an empty request box, and rename synced boards with a suffix instead of stopping sync. Widget generation now follows the host theme, Chinese labels, China market colors and a visible data cutoff, validation rejects external scripts and stylesheets that would render blank, and new widgets default to half the board width.
