"""One-shot Feishu live-reminder worker.

Run this process once per minute from the platform scheduler, for example:
``python -m server.app.reminder_worker``.
It deliberately stays outside the FastAPI web process so multiple web workers
cannot independently send the same reminder.
"""
from __future__ import annotations

import asyncio
import os

from .main import dispatch_due_live_reminders, init_database


def enabled() -> bool:
    return os.getenv("FEISHU_REMINDER_ENABLED", "false").strip().lower() in {"1", "true", "yes"}


def main() -> None:
    init_database()
    if not enabled():
        return
    asyncio.run(dispatch_due_live_reminders())


if __name__ == "__main__":
    main()
