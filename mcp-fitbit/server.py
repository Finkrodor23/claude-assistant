import os
from datetime import date
from pathlib import Path


def _load_env():
    """Load .env file before local imports (auth.py reads env vars at import time)."""
    p = Path(os.environ.get("FITBIT_ENV_FILE", str(Path(__file__).parent / ".env")))
    if not p.exists():
        return
    for line in p.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, _, v = line.partition("=")
            os.environ.setdefault(k.strip(), v.strip())


_load_env()

import requests
from mcp.server.fastmcp import FastMCP

from auth import auth_headers

mcp = FastMCP("fitbit")
API = "https://api.fitbit.com"


def _resolve_date(d: str) -> str:
    return date.today().strftime("%Y-%m-%d") if d == "today" else d


@mcp.tool()
def get_sleep_data(target_date: str = "today") -> dict:
    """Get sleep summary for a given date.

    Args:
        target_date: Date in YYYY-MM-DD format, or 'today' (default).

    Returns:
        Total sleep time, time in bed, sleep efficiency, and sleep stage breakdown.
    """
    d = _resolve_date(target_date)
    resp = requests.get(
        f"{API}/1.2/user/-/sleep/date/{d}.json",
        headers=auth_headers(),
        timeout=10,
    )
    resp.raise_for_status()
    data = resp.json()

    summary = data.get("summary", {})
    records = data.get("sleep", [])
    stages = summary.get("stages", {})

    return {
        "date": d,
        "total_sleep_minutes": summary.get("totalMinutesAsleep", 0),
        "total_time_in_bed_minutes": summary.get("totalTimeInBed", 0),
        "efficiency_pct": records[0].get("efficiency") if records else None,
        "sleep_records": len(records),
        "stages": {
            "deep_minutes": stages.get("deep", 0),
            "light_minutes": stages.get("light", 0),
            "rem_minutes": stages.get("rem", 0),
            "wake_minutes": stages.get("wake", 0),
        },
    }


@mcp.tool()
def get_calories(target_date: str = "today") -> dict:
    """Get calorie burn data for a given date.

    Args:
        target_date: Date in YYYY-MM-DD format, or 'today' (default).

    Returns:
        Total calories out, BMR calories, active calories, and daily goal.
    """
    d = _resolve_date(target_date)
    resp = requests.get(
        f"{API}/1/user/-/activities/date/{d}.json",
        headers=auth_headers(),
        timeout=10,
    )
    resp.raise_for_status()
    data = resp.json()

    summary = data.get("summary", {})
    goals = data.get("goals", {})

    return {
        "date": d,
        "calories_out": summary.get("caloriesOut", 0),
        "calories_bmr": summary.get("caloriesBMR", 0),
        "activity_calories": summary.get("activityCalories", 0),
        "marginal_calories": summary.get("marginalCalories", 0),
        "goal_calories_out": goals.get("caloriesOut"),
    }


@mcp.tool()
def get_steps(target_date: str = "today") -> dict:
    """Get step and distance data for a given date.

    Args:
        target_date: Date in YYYY-MM-DD format, or 'today' (default).

    Returns:
        Steps, distance, floors climbed, active minutes, and daily goal.
    """
    d = _resolve_date(target_date)
    resp = requests.get(
        f"{API}/1/user/-/activities/date/{d}.json",
        headers=auth_headers(),
        timeout=10,
    )
    resp.raise_for_status()
    data = resp.json()

    summary = data.get("summary", {})
    goals = data.get("goals", {})
    distances = summary.get("distances", [])
    total_km = next(
        (x["distance"] for x in distances if x.get("activity") == "total"), 0
    )

    return {
        "date": d,
        "steps": summary.get("steps", 0),
        "distance_km": round(total_km, 2),
        "floors": summary.get("floors", 0),
        "sedentary_minutes": summary.get("sedentaryMinutes", 0),
        "lightly_active_minutes": summary.get("lightlyActiveMinutes", 0),
        "fairly_active_minutes": summary.get("fairlyActiveMinutes", 0),
        "very_active_minutes": summary.get("veryActiveMinutes", 0),
        "goal_steps": goals.get("steps"),
    }


@mcp.tool()
def get_heart_rate(target_date: str = "today") -> dict:
    """Get heart rate data for a given date.

    Args:
        target_date: Date in YYYY-MM-DD format, or 'today' (default).

    Returns:
        Resting heart rate and time spent in each heart rate zone.
    """
    d = _resolve_date(target_date)
    resp = requests.get(
        f"{API}/1/user/-/activities/heart/date/{d}/1d.json",
        headers=auth_headers(),
        timeout=10,
    )
    resp.raise_for_status()
    data = resp.json()

    records = data.get("activities-heart", [])
    value = records[0].get("value", {}) if records else {}
    zones = value.get("heartRateZones", [])

    return {
        "date": d,
        "resting_heart_rate": value.get("restingHeartRate"),
        "zones": [
            {
                "name": z["name"],
                "range_bpm": f"{z.get('min', '?')}–{z.get('max', '?')}",
                "minutes": z.get("minutes", 0),
                "calories_out": round(z.get("caloriesOut", 0), 1),
            }
            for z in zones
        ],
    }


@mcp.tool()
def get_weight(target_date: str = "today") -> dict:
    """Get body weight log for a given date.

    Args:
        target_date: Date in YYYY-MM-DD format, or 'today' (default).

    Returns:
        Most recent weight entry for the day, including BMI and body fat % if logged.
    """
    d = _resolve_date(target_date)
    resp = requests.get(
        f"{API}/1/user/-/body/log/weight/date/{d}.json",
        headers=auth_headers(),
        timeout=10,
    )
    resp.raise_for_status()
    data = resp.json()

    entries = data.get("weight", [])
    if not entries:
        return {"date": d, "weight_kg": None, "bmi": None, "fat_pct": None}

    # Most recent entry of the day
    entry = entries[-1]
    return {
        "date": d,
        "weight_kg": entry.get("weight"),
        "bmi": entry.get("bmi"),
        "fat_pct": entry.get("fat"),
    }


if __name__ == "__main__":
    mcp.run()
