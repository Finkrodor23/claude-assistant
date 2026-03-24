#!/usr/bin/env python3
"""
Morning Briefing
Fetches today's calendar, unread emails, Brussels weather, and business news.
Generates briefing.html and opens it in the default browser.

Requirements:
    pip install anthropic

Environment variables:
    ANTHROPIC_API_KEY       Required — your Anthropic API key
    M365_MCP_AUTH_TOKEN     Optional — Bearer token for Microsoft 365 MCP server
                            (if not set, M365 data will be skipped with a note)
"""

import json
import os
import webbrowser
from datetime import datetime
from pathlib import Path

import anthropic


# ── helpers ──────────────────────────────────────────────────────────────────

def _extract_json(text: str) -> dict | None:
    """Pull the first {...} block out of a string and parse it."""
    start = text.find("{")
    end = text.rfind("}") + 1
    if start >= 0 and end > start:
        try:
            return json.loads(text[start:end])
        except json.JSONDecodeError:
            pass
    return None


def _last_text(content: list) -> str:
    """Return the text of the last TextBlock in a content list."""
    for block in reversed(content):
        if hasattr(block, "text"):
            return block.text.strip()
    return ""


# ── data fetching ─────────────────────────────────────────────────────────────

def fetch_m365(client: anthropic.Anthropic) -> dict:
    """Call the Microsoft 365 MCP server for calendar + emails."""
    auth_token = os.environ.get("M365_MCP_AUTH_TOKEN")
    if not auth_token:
        return {
            "_unavailable": True,
            "_reason": "M365_MCP_AUTH_TOKEN not set — skipping Microsoft 365 data.",
        }

    today = datetime.now().strftime("%Y-%m-%d")

    server: dict = {
        "type": "url",
        "url": "https://microsoft365.mcp.claude.com/mcp",
        "name": "microsoft365",
    }
    if auth_token:
        server["authorization_token"] = auth_token

    try:
        response = client.beta.messages.create(
            model="claude-opus-4-6",
            max_tokens=4096,
            mcp_servers=[server],
            messages=[
                {
                    "role": "user",
                    "content": (
                        f"Fetch my Microsoft 365 data for today ({today}) and return "
                        "ONLY valid JSON — no prose, no markdown fences.\n\n"
                        "Required format:\n"
                        '{"calendar": [{"time": "HH:MM", "title": "...", '
                        '"location": "...", "attendees": 0}], '
                        '"emails": [{"from": "...", "subject": "...", '
                        '"received": "...", "preview": "..."}]}\n\n'
                        "calendar: all events today.\n"
                        "emails: last 10 unread, preview = first 120 chars of body."
                    ),
                }
            ],
            betas=["mcp-client-2025-04-04"],
        )
        data = _extract_json(_last_text(response.content))
        return data if data else {"_raw": _last_text(response.content)}
    except Exception as exc:
        return {"_unavailable": True, "_reason": f"M365 error: {exc}"}


def fetch_weather_and_news(client: anthropic.Anthropic) -> dict:
    """Use web search to get Brussels weather and business news."""
    today_label = datetime.now().strftime("%B %d, %Y")

    messages: list = [
        {
            "role": "user",
            "content": (
                f"Today is {today_label}. Search the web and return ONLY valid JSON "
                "— no prose, no markdown fences.\n\n"
                "Required format:\n"
                '{"weather": {"temperature": "XX°C", "feels_like": "XX°C", '
                '"conditions": "...", "wind": "...", "humidity": "...", '
                '"forecast": "one-sentence outlook for the rest of the day"}, '
                '"news": [{"headline": "...", "source": "...", "summary": "...", '
                '"url": ""}]}\n\n'
                "weather: current conditions in Brussels, Belgium.\n"
                "news: top 3 business / consulting headlines from the last 24 hours."
            ),
        }
    ]

    # Agentic loop — web_search_20260209 may trigger pause_turn
    max_continuations = 5
    for _ in range(max_continuations):
        response = client.messages.create(
            model="claude-opus-4-6",
            max_tokens=2048,
            tools=[{"type": "web_search_20260209", "name": "web_search"}],
            messages=messages,
        )

        if response.stop_reason == "end_turn":
            data = _extract_json(_last_text(response.content))
            return data if data else {"_raw": _last_text(response.content)}

        if response.stop_reason == "pause_turn":
            # Server-side loop hit its limit; continue from where it left off
            messages = [messages[0], {"role": "assistant", "content": response.content}]
            continue

        # stop_reason == "tool_use" — should not happen with server-side tools,
        # but handle gracefully
        messages.append({"role": "assistant", "content": response.content})

    return {"_raw": "Reached max continuations without a final answer."}


# ── HTML generation ───────────────────────────────────────────────────────────

def _weather_html(weather: dict | None) -> str:
    if not weather:
        return '<div class="empty">Unavailable</div>'
    temp        = weather.get("temperature", "")
    feels       = weather.get("feels_like", "")
    conditions  = weather.get("conditions", "")
    wind        = weather.get("wind", "")
    humidity    = weather.get("humidity", "")
    forecast    = weather.get("forecast", "")
    details = " &nbsp;·&nbsp; ".join(filter(None, [
        f"💨 {wind}" if wind else "",
        f"💧 {humidity}" if humidity else "",
        f"Feels like {feels}" if feels else "",
    ]))
    return f"""
        <div class="weather-row">
            <span class="temp">{temp}</span>
            <span class="cond">{conditions}</span>
        </div>
        {f'<div class="sub">{details}</div>' if details else ""}
        {f'<div class="forecast">{forecast}</div>' if forecast else ""}
    """


def _calendar_html(events: list) -> str:
    if not events:
        return '<div class="empty">No events today</div>'
    items = ""
    for e in events:
        loc = f'<div class="sub">📍 {e["location"]}</div>' if e.get("location") else ""
        att = f'<div class="sub">👥 {e["attendees"]} attendees</div>' if e.get("attendees") else ""
        items += f"""
        <div class="item">
            <span class="meta">{e.get("time", "")}</span>
            <div class="title">{e.get("title", "")}</div>
            {loc}{att}
        </div>"""
    return items


def _news_html(news: list) -> str:
    if not news:
        return '<div class="empty">Unavailable</div>'
    items = ""
    for n in news:
        url = n.get("url", "")
        headline = (
            f'<a href="{url}" class="news-link">{n.get("headline", "")}</a>'
            if url else n.get("headline", "")
        )
        items += f"""
        <div class="item">
            <div class="source">{n.get("source", "")}</div>
            <div class="title">{headline}</div>
            {f'<div class="sub">{n.get("summary", "")}</div>' if n.get("summary") else ""}
        </div>"""
    return items


def _emails_html(emails: list) -> str:
    if not emails:
        return '<div class="empty">No unread emails</div>'
    items = ""
    for em in emails:
        items += f"""
        <div class="item">
            <span class="meta">{em.get("received", "")}</span>
            <div class="from">{em.get("from", "")}</div>
            <div class="title">{em.get("subject", "")}</div>
            {f'<div class="sub">{em.get("preview", "")}</div>' if em.get("preview") else ""}
        </div>"""
    return items


def generate_html(today: str, m365: dict, search: dict) -> str:
    weather_block   = _weather_html(search.get("weather") if isinstance(search.get("weather"), dict) else None)
    calendar_block  = _calendar_html(m365.get("calendar", []))
    news_block      = _news_html(search.get("news", []))
    emails_block    = _emails_html(m365.get("emails", []))

    m365_notice = ""
    if m365.get("_unavailable"):
        m365_notice = f'<div class="notice">{m365["_reason"]}</div>'

    raw_block = ""
    if "_raw" in m365:
        raw_block += f'<div class="card full-width"><div class="card-header">M365 raw response</div><pre class="raw-text">{m365["_raw"][:2000]}</pre></div>'
    if "_raw" in search:
        raw_block += f'<div class="card full-width"><div class="card-header">Search raw response</div><pre class="raw-text">{search["_raw"][:2000]}</pre></div>'

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Morning Briefing — {today}</title>
  <style>
    *, *::before, *::after {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #080e1a;
      color: #cbd5e1;
      min-height: 100vh;
      padding: 2rem;
    }}
    .header {{
      text-align: center;
      margin-bottom: 2.5rem;
      padding-bottom: 1.75rem;
      border-bottom: 1px solid #1a2540;
    }}
    .header h1 {{
      font-size: 2.2rem;
      font-weight: 300;
      color: #f1f5f9;
      letter-spacing: -0.02em;
    }}
    .header .date {{
      margin-top: 0.4rem;
      color: #3d5280;
      font-size: 0.82rem;
      letter-spacing: 0.1em;
      text-transform: uppercase;
    }}
    .notice {{
      background: #1a2030;
      border: 1px solid #2a3555;
      border-radius: 8px;
      padding: 0.75rem 1rem;
      font-size: 0.82rem;
      color: #6b7fa8;
      text-align: center;
      margin-bottom: 1.25rem;
      max-width: 1400px;
      margin-left: auto;
      margin-right: auto;
    }}
    .grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 1.25rem;
      max-width: 1400px;
      margin: 0 auto;
    }}
    .card {{
      background: #0e1625;
      border: 1px solid #1a2540;
      border-radius: 12px;
      padding: 1.5rem;
    }}
    .card.full-width {{ grid-column: 1 / -1; }}
    .card-header {{
      font-size: 0.68rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.13em;
      color: #3d5280;
      margin-bottom: 1.25rem;
    }}
    .item {{
      padding: 0.85rem 0;
      border-bottom: 1px solid #1a2540;
    }}
    .item:last-child {{ border-bottom: none; }}
    .meta {{
      display: block;
      font-size: 0.7rem;
      color: #3d5280;
      margin-bottom: 0.2rem;
      font-variant-numeric: tabular-nums;
    }}
    .title {{
      font-size: 0.875rem;
      color: #e2e8f0;
      font-weight: 500;
      line-height: 1.45;
    }}
    .from {{
      font-size: 0.75rem;
      color: #4a6090;
      margin-bottom: 0.15rem;
    }}
    .source {{
      font-size: 0.68rem;
      color: #3b6fd4;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      margin-bottom: 0.2rem;
    }}
    .sub {{
      font-size: 0.78rem;
      color: #4a6090;
      margin-top: 0.3rem;
      line-height: 1.5;
    }}
    .weather-row {{
      display: flex;
      align-items: baseline;
      gap: 1rem;
      margin-bottom: 0.5rem;
    }}
    .temp {{
      font-size: 3rem;
      font-weight: 200;
      color: #f1f5f9;
      letter-spacing: -0.03em;
      line-height: 1;
    }}
    .cond {{
      font-size: 1rem;
      color: #8fa8cc;
    }}
    .forecast {{
      font-size: 0.82rem;
      color: #4a6090;
      margin-top: 0.75rem;
      padding-top: 0.75rem;
      border-top: 1px solid #1a2540;
      line-height: 1.6;
    }}
    .news-link {{ color: #e2e8f0; text-decoration: none; }}
    .news-link:hover {{ color: #60a5fa; text-decoration: underline; }}
    .empty {{
      color: #253045;
      font-style: italic;
      font-size: 0.82rem;
      padding: 0.4rem 0;
    }}
    .raw-text {{
      font-family: monospace;
      font-size: 0.75rem;
      color: #4a6090;
      white-space: pre-wrap;
      word-break: break-all;
      line-height: 1.6;
    }}
    @media (max-width: 640px) {{
      body {{ padding: 1rem; }}
      .header h1 {{ font-size: 1.6rem; }}
      .temp {{ font-size: 2.2rem; }}
    }}
  </style>
</head>
<body>
  <header class="header">
    <h1>Good morning, Marc</h1>
    <div class="date">{today}</div>
  </header>

  {m365_notice}

  <div class="grid">
    <div class="card">
      <div class="card-header">🌤 Brussels Weather</div>
      {weather_block}
    </div>

    <div class="card">
      <div class="card-header">📅 Today's Calendar</div>
      {calendar_block}
    </div>

    <div class="card">
      <div class="card-header">📰 Business &amp; Consulting</div>
      {news_block}
    </div>

    <div class="card full-width">
      <div class="card-header">📬 Unread Emails</div>
      {emails_block}
    </div>

    {raw_block}
  </div>
</body>
</html>"""


# ── main ──────────────────────────────────────────────────────────────────────

def main() -> None:
    client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY from env
    today  = datetime.now().strftime("%A, %B %d, %Y")

    print("📅  Fetching Microsoft 365 data …")
    m365 = fetch_m365(client)

    print("🌐  Fetching weather and news …")
    search = fetch_weather_and_news(client)

    print("🖊   Generating briefing …")
    html = generate_html(today, m365, search)

    output = Path(__file__).parent / "briefing.html"
    output.write_text(html, encoding="utf-8")
    print(f"✅  Saved: {output}")

    webbrowser.open(output.as_uri())
    print("🌍  Opened in browser.")


if __name__ == "__main__":
    main()
