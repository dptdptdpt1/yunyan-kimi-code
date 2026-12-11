---
"kimi-code-app": patch
---

Stop cloud Chat replies for real by sending `user.interrupt` and waiting for the session to become idle, and recognize the stopping and terminated session states instead of failing on them.
