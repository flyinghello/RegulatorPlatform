"""Process durable AI work independently from browser connections.

Run with AI_JOB_WORKER_ENABLED=true python -m server.app.ai_worker.
Use --once for a scheduler; otherwise the process waits for new queued work.
"""
import argparse
import asyncio
import logging
import os

from .main import init_database, process_next_ai_job


async def run(once: bool = False) -> None:
    while True:
        try:
            processed = await process_next_ai_job()
        except Exception:
            logging.exception("Durable AI worker iteration failed")
            processed = False
        if once:
            return
        if not processed:
            await asyncio.sleep(2)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    if os.getenv("AI_JOB_WORKER_ENABLED", "false").strip().lower() not in {"1", "true", "yes"}:
        return
    init_database()
    asyncio.run(run(args.once))


if __name__ == "__main__":
    main()
