"""Korea-local time helpers. All planning happens in KST."""

from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

KST = ZoneInfo("Asia/Seoul")


def as_kst(dt: datetime) -> datetime:
    """Treat naive datetimes as KST and convert aware ones to KST."""
    return dt.replace(tzinfo=KST) if dt.tzinfo is None else dt.astimezone(KST)


def next_window_start(dt: datetime, day_start: time, day_end: time) -> datetime:
    """Earliest moment at or after `dt` that falls inside the daily travel window."""
    dt = as_kst(dt)
    opens = datetime.combine(dt.date(), day_start, KST)
    closes = datetime.combine(dt.date(), day_end, KST)
    if dt < opens:
        return opens
    if dt >= closes:
        return opens + timedelta(days=1)
    return dt
