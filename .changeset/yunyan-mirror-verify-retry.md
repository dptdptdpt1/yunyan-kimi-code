---
"kimi-code-app": patch
---

Retry slow or interrupted GitCode mirror download verification up to three times with longer transfer timeouts, while still failing immediately on integrity mismatches.
