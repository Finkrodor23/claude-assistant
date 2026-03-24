import os
from pathlib import Path


def _load_env():
    p = Path(os.environ.get("LOCATION_ENV_FILE", str(Path(__file__).parent / ".env")))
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

mcp = FastMCP("location")

API_KEY = os.environ.get("GOOGLE_LOCATION_API_KEY", "")

GEOLOCATION_URL = "https://www.googleapis.com/geolocation/v1/geolocate"
GEOCODE_URL     = "https://maps.googleapis.com/maps/api/geocode/json"
POLLEN_URL      = "https://pollen.googleapis.com/v1/forecast:lookup"
AQ_URL          = "https://airquality.googleapis.com/v1/currentConditions:lookup"
WEATHER_URL     = "https://api.open-meteo.com/v1/forecast"

WMO_CONDITIONS = {
    0: "Clear sky",    1: "Mainly clear",   2: "Partly cloudy",  3: "Overcast",
    45: "Fog",         48: "Freezing fog",
    51: "Light drizzle", 53: "Drizzle",     55: "Heavy drizzle",
    61: "Light rain",  63: "Moderate rain", 65: "Heavy rain",
    71: "Light snow",  73: "Moderate snow", 75: "Heavy snow",    77: "Snow grains",
    80: "Light showers", 81: "Rain showers", 82: "Heavy showers",
    85: "Snow showers", 86: "Heavy snow showers",
    95: "Thunderstorm", 96: "Thunderstorm + hail", 99: "Heavy thunderstorm",
}


def _require_key() -> str | None:
    if not API_KEY:
        return "GOOGLE_LOCATION_API_KEY environment variable not set"
    return None


def _reverse_geocode(lat: float, lng: float) -> str:
    """Return 'City, State' string for lat/lng, or fallback string."""
    try:
        resp = requests.get(
            GEOCODE_URL,
            params={"latlng": f"{lat},{lng}", "result_type": "locality", "key": API_KEY},
            timeout=8,
        )
        results = resp.json().get("results", [])
        if results:
            components = results[0].get("address_components", [])
            city  = next((c["short_name"] for c in components if "locality" in c["types"]), None)
            state = next((c["short_name"] for c in components if "administrative_area_level_1" in c["types"]), None)
            if city:
                return f"{city}, {state}" if state else city
    except Exception:
        pass
    return f"{lat:.2f}, {lng:.2f}"


# ── Tools ────────────────────────────────────────────────────


@mcp.tool()
def get_current_location() -> dict:
    """Get current approximate location using the Google Geolocation API (IP-based).

    Returns:
        lat, lng, accuracy_meters, display (city name via reverse geocode).
    """
    err = _require_key()
    if err:
        return {"error": err}

    resp = requests.post(
        f"{GEOLOCATION_URL}?key={API_KEY}",
        json={},
        timeout=10,
    )
    resp.raise_for_status()
    data = resp.json()

    loc = data.get("location", {})
    lat = loc.get("lat")
    lng = loc.get("lng")

    return {
        "lat":             lat,
        "lng":             lng,
        "accuracy_meters": data.get("accuracy"),
        "display":         _reverse_geocode(lat, lng) if lat and lng else None,
    }


@mcp.tool()
def get_weather(lat: float, lng: float) -> dict:
    """Get current weather conditions and hourly forecast using Open-Meteo (no API key required).

    Args:
        lat: Latitude.
        lng: Longitude.

    Returns:
        temperature_c/f, feels_like_c/f, humidity_pct, wind_mph, condition, condition_code,
        and hourly_forecast (list of {hour, temp_c, temp_f} every 2 hours for today).
    """
    resp = requests.get(
        WEATHER_URL,
        params={
            "latitude":          lat,
            "longitude":         lng,
            "current":           "temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m",
            "hourly":            "temperature_2m",
            "temperature_unit":  "celsius",
            "wind_speed_unit":   "mph",
            "timezone":          "auto",
            "forecast_days":     1,
        },
        timeout=10,
    )
    resp.raise_for_status()
    data    = resp.json()
    current = data.get("current", {})

    code   = current.get("weather_code", 0)
    temp_c = round(current.get("temperature_2m", 0), 1)
    feel_c = round(current.get("apparent_temperature", 0), 1)

    # Hourly forecast: every 2 hours for today (indices 0, 2, 4, …, 22)
    hourly_times = data.get("hourly", {}).get("time", [])
    hourly_temps = data.get("hourly", {}).get("temperature_2m", [])
    hourly_forecast = []
    for i, (t, tc) in enumerate(zip(hourly_times, hourly_temps)):
        if i % 2 == 0:
            hour_label = t[11:16] if len(t) >= 16 else str(t)
            hourly_forecast.append({
                "hour":   hour_label,
                "temp_c": round(tc, 1),
                "temp_f": round(tc * 9 / 5 + 32, 1),
            })

    return {
        "temperature_c":   temp_c,
        "temperature_f":   round(temp_c * 9 / 5 + 32),
        "feels_like_c":    feel_c,
        "feels_like_f":    round(feel_c * 9 / 5 + 32),
        "humidity_pct":    current.get("relative_humidity_2m"),
        "wind_mph":        round(current.get("wind_speed_10m", 0)),
        "condition":       WMO_CONDITIONS.get(code, "Unknown"),
        "condition_code":  code,
        "hourly_forecast": hourly_forecast,
    }


@mcp.tool()
def get_pollen_forecast(lat: float, lng: float, days: int = 3) -> dict:
    """Get pollen forecast for a location using the Google Pollen API.

    Args:
        lat: Latitude.
        lng: Longitude.
        days: Number of forecast days (1–5). Default 3.

    Returns:
        Daily pollen index for tree, grass, and weed pollen, plus risk level descriptions.
    """
    err = _require_key()
    if err:
        return {"error": err}

    params = {
        "key":                API_KEY,
        "location.latitude":  lat,
        "location.longitude": lng,
        "days":               min(max(days, 1), 5),
        "languageCode":       "en",
    }
    resp = requests.get(POLLEN_URL, params=params, timeout=10)
    resp.raise_for_status()
    data = resp.json()

    results = []
    for day in data.get("dailyInfo", []):
        date_obj = day.get("date", {})
        date_str = f"{date_obj.get('year')}-{str(date_obj.get('month', 0)).zfill(2)}-{str(date_obj.get('day', 0)).zfill(2)}"
        day_result = {"date": date_str, "pollen_types": []}
        for pt in day.get("pollenTypeInfo", []):
            day_result["pollen_types"].append({
                "type":        pt.get("displayName"),
                "index_value": pt.get("indexInfo", {}).get("value"),
                "index_label": pt.get("indexInfo", {}).get("category"),
                "in_season":   pt.get("inSeason", False),
            })
        results.append(day_result)

    return {"forecast": results, "location": {"lat": lat, "lng": lng}}


@mcp.tool()
def get_air_quality(lat: float, lng: float) -> dict:
    """Get current air quality at a location using the Google Air Quality API.

    Args:
        lat: Latitude.
        lng: Longitude.

    Returns:
        AQI (US), dominant pollutant, health recommendation, and individual pollutant levels.
    """
    err = _require_key()
    if err:
        return {"error": err}

    resp = requests.post(
        f"{AQ_URL}?key={API_KEY}",
        json={
            "location": {"latitude": lat, "longitude": lng},
            "extraComputations": ["HEALTH_RECOMMENDATIONS", "DOMINANT_POLLUTANT_CONCENTRATION"],
            "uaqiColorPalette": "RED_GREEN",
        },
        timeout=10,
    )
    resp.raise_for_status()
    data = resp.json()

    indexes = data.get("indexes", [])
    uaqi    = next((x for x in indexes if x.get("code") == "uaqi"),    indexes[0] if indexes else {})
    usa_aqi = next((x for x in indexes if x.get("code") == "usa_epa"), None)
    primary = usa_aqi or uaqi

    result = {
        "aqi":                   primary.get("aqiDisplay") or primary.get("aqi"),
        "aqi_label":             primary.get("category"),
        "dominant_pollutant":    primary.get("dominantPollutant"),
        "health_recommendation": data.get("healthRecommendations", {}).get("generalPopulation"),
        "pollutants":            [],
    }
    for p in data.get("pollutants", []):
        conc = p.get("concentration", {})
        result["pollutants"].append({
            "name":  p.get("displayName"),
            "code":  p.get("code"),
            "value": conc.get("value"),
            "unit":  conc.get("units"),
        })
    return result


@mcp.tool()
def get_location_conditions(
    lat: float | None = None,
    lng: float | None = None,
    pollen_days: int = 3,
) -> dict:
    """One-shot: get location, weather, pollen, and air quality.

    Auto-detects location via Geolocation API if lat/lng not provided.

    Args:
        lat: Latitude override.
        lng: Longitude override.
        pollen_days: Days of pollen forecast (1–5). Default 3.

    Returns:
        location (with display name), weather, air_quality, pollen_forecast.
    """
    if lat is None or lng is None:
        loc = get_current_location()
        if "error" in loc:
            return loc
        lat     = loc["lat"]
        lng     = loc["lng"]
        display = loc.get("display") or f"{lat:.2f}, {lng:.2f}"
        source  = "geolocation_api"
        accuracy = loc.get("accuracy_meters")
    else:
        display  = _reverse_geocode(lat, lng)
        source   = "provided"
        accuracy = None

    weather = get_weather(lat, lng)

    try:
        aq = get_air_quality(lat, lng)
        if "error" in aq:
            aq = {"aqi": None, "aqi_label": None, "dominant_pollutant": None, "health_recommendation": None}
    except Exception:
        aq = {"aqi": None, "aqi_label": None, "dominant_pollutant": None, "health_recommendation": None}

    try:
        pollen = get_pollen_forecast(lat, lng, pollen_days)
        pollen_forecast = pollen.get("forecast", [])
        if "error" in pollen:
            pollen_forecast = []
    except Exception:
        pollen_forecast = []

    return {
        "location": {
            "lat":             lat,
            "lng":             lng,
            "display":         display,
            "source":          source,
            "accuracy_meters": accuracy,
        },
        "weather":         weather,
        "air_quality":     aq,
        "pollen_forecast": pollen_forecast,
    }


if __name__ == "__main__":
    mcp.run()
