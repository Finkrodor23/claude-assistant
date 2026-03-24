"""Run this once to authorize Google Calendar access and save token.json."""
from auth import get_calendar_service

print("Authorizing Google Calendar...")
svc = get_calendar_service()
# Quick test to confirm it works
result = svc.calendarList().list().execute()
calendars = result.get("items", [])
print(f"\nSuccess! Found {len(calendars)} calendar(s):")
for c in calendars:
    print(f"  - {c.get('summary', '?')}  ({c['id']})")
print("\ntoken.json saved. You can now restart Claude Code.")
