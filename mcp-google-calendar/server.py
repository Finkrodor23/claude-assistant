import csv
import os
from datetime import datetime, timezone, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo


def _load_env():
    """Load .env file from the server directory."""
    p = Path(os.environ.get("GCAL_ENV_FILE", str(Path(__file__).parent / ".env")))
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

from auth import get_calendar_service

mcp = FastMCP("google-calendar")

MAPS_API_KEY = os.environ.get("MAPS_API_KEY")
SECONDARY_CALENDAR_ID = os.environ.get("GOOGLE_SECONDARY_CALENDAR_ID", "")
MT = ZoneInfo(os.environ.get("LOCAL_TIMEZONE", "America/Denver"))

# ── Load locations config ───────────────────────────────────

_DIR = os.path.dirname(__file__)
_LOCATIONS_FILE = os.path.join(_DIR, "locations.csv")

def _load_locations() -> dict[str, str]:
    locs = {}
    if not os.path.exists(_LOCATIONS_FILE):
        return locs
    with open(_LOCATIONS_FILE, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            locs[row["key"]] = row["address"]
    return locs

LOCATIONS = _load_locations()


# ── Calendar tools ──────────────────────────────────────────

@mcp.tool()
def list_calendars() -> list[dict]:
    """List all calendars in the user's Google account."""
    svc = get_calendar_service()
    result = svc.calendarList().list().execute()
    return [
        {"id": c["id"], "name": c.get("summary", ""), "primary": c.get("primary", False)}
        for c in result.get("items", [])
    ]


@mcp.tool()
def get_events(
    calendar_id: str = "primary",
    time_min: str = "",
    time_max: str = "",
    max_results: int = 20,
    query: str = "",
) -> list[dict]:
    """Get events from a Google Calendar.

    Args:
        calendar_id: Calendar ID, defaults to 'primary'.
        time_min: Start of range in ISO 8601 format (e.g. '2026-03-19T00:00:00Z').
                  Defaults to now.
        time_max: End of range in ISO 8601 format. Defaults to 7 days from now.
        max_results: Maximum number of events to return (default 20, max 100).
        query: Free-text search string to filter events.

    Returns:
        List of events with id, summary, start, end, location, description, attendees.
    """
    svc = get_calendar_service()

    now = datetime.now(timezone.utc)
    if not time_min:
        time_min = now.isoformat()
    if not time_max:
        time_max = (now + timedelta(days=7)).isoformat()

    kwargs = dict(
        calendarId=calendar_id,
        timeMin=time_min,
        timeMax=time_max,
        maxResults=min(max_results, 100),
        singleEvents=True,
        orderBy="startTime",
    )
    if query:
        kwargs["q"] = query

    result = svc.events().list(**kwargs).execute()

    events = []
    for e in result.get("items", []):
        start = e.get("start", {})
        end   = e.get("end", {})
        events.append({
            "id":          e.get("id"),
            "summary":     e.get("summary", "(no title)"),
            "start":       start.get("dateTime") or start.get("date"),
            "end":         end.get("dateTime")   or end.get("date"),
            "location":    e.get("location"),
            "description": e.get("description"),
            "attendees":   [a.get("email") for a in e.get("attendees", [])],
            "status":      e.get("status"),
            "html_link":   e.get("htmlLink"),
        })
    return events


@mcp.tool()
def get_events_range(
    calendar_id: str = "primary",
    date: str = "",
    days: int = 1,
) -> list[dict]:
    """Get events for a specific date or range anchored in Mountain Time.

    Args:
        calendar_id: Calendar ID, defaults to 'primary'.
        date: Date in YYYY-MM-DD format (Mountain Time). Defaults to today.
        days: Number of days to fetch starting from date. Default 1.
    """
    if date:
        anchor = datetime.strptime(date, "%Y-%m-%d").replace(tzinfo=MT)
    else:
        anchor = datetime.now(MT).replace(hour=0, minute=0, second=0, microsecond=0)

    start = anchor.replace(hour=0, minute=0, second=0, microsecond=0)
    end   = start + timedelta(days=days)

    return get_events(
        calendar_id=calendar_id,
        time_min=start.isoformat(),
        time_max=end.isoformat(),
        max_results=100,
    )


@mcp.tool()
def infer_current_location() -> dict:
    """Infer current location by looking at calendar events yesterday around noon (MT).

    Logic: checks both Google (primary + L&M) and attempts to find the most relevant
    location from events between 10am–2pm yesterday. Falls back to home address.

    Returns:
        inferred_address, source (event title or 'home fallback'), confidence.
    """
    yesterday = (datetime.now(MT) - timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    window_start = yesterday.replace(hour=10)
    window_end   = yesterday.replace(hour=14)

    svc = get_calendar_service()
    all_events = []

    cal_ids = list(filter(None, ["primary", SECONDARY_CALENDAR_ID]))
    for cal_id in cal_ids:
        try:
            result = svc.events().list(
                calendarId=cal_id,
                timeMin=window_start.isoformat(),
                timeMax=window_end.isoformat(),
                singleEvents=True,
                orderBy="startTime",
                maxResults=10,
            ).execute()
            all_events.extend(result.get("items", []))
        except Exception:
            pass

    # Look for events with a location field first
    for e in all_events:
        loc = e.get("location", "").strip()
        if loc and len(loc) > 5:
            return {
                "inferred_address": loc,
                "source":           e.get("summary", "unknown event"),
                "confidence":       "high",
                "note":             "Location from calendar event yesterday ~noon",
            }

    # Look for flight "land" events earlier in the day — means arrived somewhere
    yesterday_full_start = yesterday.isoformat()
    yesterday_full_end   = (yesterday + timedelta(days=1)).isoformat()
    for cal_id in cal_ids:
        try:
            result = svc.events().list(
                calendarId=cal_id,
                timeMin=yesterday_full_start,
                timeMax=yesterday_full_end,
                singleEvents=True,
                orderBy="startTime",
                maxResults=20,
            ).execute()
            for e in result.get("items", []):
                title = e.get("summary", "").lower()
                if any(kw in title for kw in ["land", "arrive", "arrival"]):
                    loc = e.get("location", "").strip()
                    if loc:
                        return {
                            "inferred_address": loc,
                            "source":           e.get("summary"),
                            "confidence":       "high",
                            "note":             "Based on landing/arrival event yesterday",
                        }
        except Exception:
            pass

    # Fallback: home
    home = LOCATIONS.get("home", "")
    return {
        "inferred_address": home,
        "source":           "home fallback",
        "confidence":       "low",
        "note":             "No location found in yesterday's calendar — assuming home",
    }


# ── Maps / travel tools ─────────────────────────────────────

@mcp.tool()
def get_travel_time(
    origin: str,
    destination: str,
    departure_time: str = "now",
) -> dict:
    """Get driving travel time between two locations using Google Maps Directions API.

    Args:
        origin: Origin address or place name (e.g. 'Denver city center', 'DEN airport').
        destination: Destination address or place name.
        departure_time: ISO 8601 datetime for traffic-aware estimate, or 'now'.
                        Mountain Time assumed if no timezone given.

    Returns:
        duration_minutes, distance_km, summary, traffic_note.
    """
    if departure_time == "now":
        dep_ts = "now"
    else:
        try:
            if "T" in departure_time:
                dt = datetime.fromisoformat(departure_time)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=MT)
            else:
                dt = datetime.strptime(departure_time, "%Y-%m-%d %H:%M").replace(tzinfo=MT)
            dep_ts = int(dt.timestamp())
        except Exception:
            dep_ts = "now"

    if not MAPS_API_KEY:
        return {"error": "MAPS_API_KEY environment variable not set"}

    params = {
        "origin":           origin,
        "destination":      destination,
        "mode":             "driving",
        "departure_time":   dep_ts,
        "traffic_model":    "best_guess",
        "key":              MAPS_API_KEY,
    }

    resp = requests.get(
        "https://maps.googleapis.com/maps/api/directions/json",
        params=params,
        timeout=10,
    )
    resp.raise_for_status()
    data = resp.json()

    if data.get("status") != "OK":
        return {"error": data.get("status"), "message": data.get("error_message", "")}

    leg = data["routes"][0]["legs"][0]
    duration_traffic = leg.get("duration_in_traffic", leg.get("duration", {}))
    duration_normal  = leg.get("duration", {})

    normal_mins  = round(duration_normal.get("value", 0) / 60)
    traffic_mins = round(duration_traffic.get("value", 0) / 60)

    traffic_note = ""
    if traffic_mins > normal_mins + 5:
        traffic_note = f"Traffic adds ~{traffic_mins - normal_mins} min (normally {normal_mins} min)"

    return {
        "duration_minutes":         traffic_mins,
        "duration_minutes_no_traffic": normal_mins,
        "distance_km":              round(leg.get("distance", {}).get("value", 0) / 1000, 1),
        "summary":                  data["routes"][0].get("summary", ""),
        "traffic_note":             traffic_note,
        "origin_address":           leg.get("start_address"),
        "destination_address":      leg.get("end_address"),
    }


@mcp.tool()
def get_airport_transfer_recommendation(
    flight_departure_time: str,
    airport: str = "DEN",
    origin: str = "",
    is_international: bool = False,
) -> dict:
    """Calculate when to leave for the airport given a flight departure time.

    Automatically infers origin from yesterday's calendar if not provided.

    Args:
        flight_departure_time: Flight departure in ISO 8601 or 'YYYY-MM-DD HH:MM'.
                               Interpreted in the local timezone of the departure airport.
        airport: Departure airport IATA code (e.g. 'DEN', 'JFK', 'LHR').
        origin: Override origin address. If empty, inferred from yesterday's calendar.
        is_international: True for international flights (longer security buffer).

    Returns:
        Recommended leave time, breakdown of buffers, origin used, and any warnings.
    """
    airport_data = {
        "DEN": ("Denver International Airport", "America/Denver"),
        "JFK": ("John F. Kennedy International Airport", "America/New_York"),
        "LGA": ("LaGuardia Airport", "America/New_York"),
        "EWR": ("Newark Liberty International Airport", "America/New_York"),
        "LAX": ("Los Angeles International Airport", "America/Los_Angeles"),
        "ORD": ("O'Hare International Airport", "America/Chicago"),
        "SFO": ("San Francisco International Airport", "America/Los_Angeles"),
        "MIA": ("Miami International Airport", "America/New_York"),
        "BOS": ("Boston Logan International Airport", "America/New_York"),
        "SEA": ("Seattle-Tacoma International Airport", "America/Los_Angeles"),
        "ATL": ("Hartsfield-Jackson Atlanta International Airport", "America/New_York"),
        "ZRH": ("Zurich Airport", "Europe/Zurich"),
        "LHR": ("London Heathrow Airport", "Europe/London"),
        "FRA": ("Frankfurt Airport", "Europe/Berlin"),
        "MUC": ("Munich Airport", "Europe/Berlin"),
    }
    airport_code = airport.upper()
    airport_full, airport_tz_str = airport_data.get(airport_code, (f"{airport} Airport", "America/Denver"))
    airport_tz = ZoneInfo(airport_tz_str)

    # Parse departure time in airport's local timezone
    try:
        if "T" in flight_departure_time:
            dep_dt = datetime.fromisoformat(flight_departure_time)
            if dep_dt.tzinfo is None:
                dep_dt = dep_dt.replace(tzinfo=airport_tz)
        else:
            dep_dt = datetime.strptime(flight_departure_time, "%Y-%m-%d %H:%M").replace(tzinfo=airport_tz)
    except Exception:
        return {"error": "Could not parse flight_departure_time"}

    # Infer origin if not provided
    origin_note = ""
    if not origin:
        loc_info = infer_current_location()
        origin = loc_info["inferred_address"]
        origin_note = f"{loc_info['note']} (confidence: {loc_info['confidence']})"

    travel = get_travel_time(
        origin=origin,
        destination=airport_full,
        departure_time=dep_dt.isoformat(),
    )
    if "error" in travel:
        return travel

    transfer_mins   = travel["duration_minutes"]
    security_mins   = 75 if is_international else 45
    boarding_buffer = 15
    total_buffer    = transfer_mins + security_mins + boarding_buffer

    leave_dt    = dep_dt - timedelta(minutes=total_buffer)
    local_leave = leave_dt.astimezone(airport_tz)

    return {
        "leave_by":                  local_leave.strftime(f"%H:%M ({airport_tz_str})"),
        "flight_departure":          dep_dt.strftime(f"%H:%M ({airport_tz_str})"),
        "origin_used":               origin,
        "origin_note":               origin_note,
        "airport":                   airport_full,
        "transfer_minutes":          transfer_mins,
        "security_buffer_minutes":   security_mins,
        "boarding_buffer_minutes":   boarding_buffer,
        "total_buffer_minutes":      total_buffer,
        "traffic_note":              travel.get("traffic_note", ""),
        "route_summary":             travel.get("summary", ""),
        "distance_km":               travel.get("distance_km"),
    }


# ── Location management tools ────────────────────────────

@mcp.tool()
def get_locations() -> list[dict]:
    """Return all named locations from locations.csv.

    Returns:
        List of {key, address, notes} entries. Common keys: home, pt_gym, den_airport.
    """
    locs = []
    if not os.path.exists(_LOCATIONS_FILE):
        return locs
    with open(_LOCATIONS_FILE, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            locs.append({"key": row["key"], "address": row["address"], "notes": row.get("notes", "")})
    return locs


@mcp.tool()
def set_location(key: str, address: str, notes: str = "") -> dict:
    """Add or update a named location in locations.csv.

    Args:
        key: Short identifier (e.g. 'home', 'office', 'pt_gym').
        address: Full address (e.g. '1776 Curtis St Denver CO 80202').
        notes: Optional description.

    Returns:
        {ok: true, key, address} on success.
    """
    rows = []
    found = False
    if os.path.exists(_LOCATIONS_FILE):
        with open(_LOCATIONS_FILE, newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                if row["key"] == key:
                    rows.append({"key": key, "address": address, "notes": notes})
                    found = True
                else:
                    rows.append(row)
    if not found:
        rows.append({"key": key, "address": address, "notes": notes})

    with open(_LOCATIONS_FILE, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=["key", "address", "notes"])
        writer.writeheader()
        writer.writerows(rows)

    # Reload in-memory cache
    global LOCATIONS
    LOCATIONS = _load_locations()
    return {"ok": True, "key": key, "address": address}


if __name__ == "__main__":
    mcp.run()
