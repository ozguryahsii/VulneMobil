"""Celery app. Run: celery -A vm.tasks worker -B

Redis only carries the schedule. The work itself waits in PostgreSQL, so a lost or
repeated message changes nothing.
"""

from celery import Celery

from . import jobs
from .config import settings

app = Celery("vm", broker=settings().redis_url)
app.conf.update(
    task_ignore_result=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    broker_connection_retry_on_startup=True,
    timezone="UTC",
    beat_schedule={
        name: {"task": "vm.run", "args": [name], "schedule": every, "options": {"expires": every}}
        for name, (_, every) in jobs.SCHEDULE.items()
    },
)


@app.task(name="vm.run")
def run(name: str) -> None:
    jobs.SCHEDULE[name][0]()
