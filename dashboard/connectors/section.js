// Cockpit — Connectors section

const CONNECTORS = [
  {
    id: "fitbit",
    name: "Fitbit",
    type: "Custom MCP Server",
    type_detail: "mcp-fitbit/ · Python · Fitbit Web API",
    status: "active",
    purpose: "Personal health & fitness tracking",
    pulls: [
      "Sleep: duration, stages (deep/REM/light/wake), efficiency, bedtime, wake time",
      "Activity: steps, distance, floors, active minutes",
      "Heart rate: resting HR, zone breakdown (Fat Burn, Cardio, Peak)",
      "Calories: total out, BMR, activity calories",
    ],
    setup: [
      "Create a personal app at dev.fitbit.com",
      "Set FITBIT_CLIENT_ID and FITBIT_CLIENT_SECRET env vars",
      "Run the server once to trigger the OAuth flow — token.json is saved locally",
      "Register the server in Claude Code's MCP config",
    ],
    docs: "mcp-fitbit/.env.example",
  },
  {
    id: "google_calendar",
    name: "Google Calendar",
    type: "Custom MCP Server",
    type_detail: "mcp-google-calendar/ · Python · Google Calendar API v3",
    status: "active",
    purpose: "Calendar events, travel time calculations, airport transfers",
    pulls: [
      "Events: title, time, location, attendees across all configured calendars",
      "Travel time: driving duration + traffic via Google Maps Directions API",
      "Airport transfer: leave-by time calculation with security + boarding buffers",
      "Location inference: current location from yesterday's calendar events",
    ],
    setup: [
      "Create a project in Google Cloud Console, enable Calendar API + Directions API",
      "Download credentials.json (OAuth 2.0 Desktop) into mcp-google-calendar/",
      "Set MAPS_API_KEY env var (Google Maps Directions API key)",
      "Optionally set GOOGLE_SECONDARY_CALENDAR_ID for a second calendar",
      "Optionally set LOCAL_TIMEZONE (IANA, e.g. Europe/Brussels)",
      "Run auth_init.py once to complete OAuth — token.json saved locally",
      "Add personal locations to mcp-google-calendar/locations.csv (home, pt_gym, etc.)",
    ],
    docs: "mcp-google-calendar/.env.example",
  },
  {
    id: "google_maps",
    name: "Google Maps",
    type: "API (via Google Calendar MCP)",
    type_detail: "Google Maps Directions API · used internally by the Calendar MCP server",
    status: "active",
    purpose: "Driving time and route calculations",
    pulls: [
      "Duration in traffic between two addresses",
      "Route summary and distance",
      "Traffic delta (extra time vs. no-traffic baseline)",
    ],
    setup: [
      "Enabled via the same Google Cloud project as Google Calendar",
      "Requires MAPS_API_KEY env var in mcp-google-calendar/",
      "No separate MCP registration needed — called internally by the Calendar server",
    ],
    docs: "mcp-google-calendar/.env.example",
  },
  {
    id: "m365",
    name: "Microsoft 365",
    type: "Cloud MCP (Claude.ai)",
    type_detail: "claude.ai built-in · Outlook Calendar · Outlook Mail · Teams",
    status: "active",
    purpose: "Work calendar, email triage, Teams messages",
    pulls: [
      "Outlook Calendar: work meetings, accepted/declined status, attendees",
      "Outlook Mail: unread emails, search, drafts",
      "Teams: chat message search",
      "SharePoint: file and folder search",
    ],
    setup: [
      "Enabled directly in Claude.ai settings → Integrations → Microsoft 365",
      "No local server or API keys required — authenticated via your Microsoft account",
      "No additional setup needed in Claude Code",
    ],
    docs: null,
  },
];

const TYPE_BADGE = {
  "Custom MCP Server": "badge-green",
  "API (via Google Calendar MCP)": "badge-gray",
  "Cloud MCP (Claude.ai)": "badge-yellow",
};

export async function render(container) {
  container.innerHTML = `
    <div class="section-header">
      <div class="section-header-left">
        <div class="section-title">Connectors</div>
        <div class="section-subtitle">${CONNECTORS.length} integrations · how data gets into the Cockpit</div>
      </div>
    </div>
    ${CONNECTORS.map(renderCard).join('')}
  `;
}

function renderCard(c) {
  const badgeClass = TYPE_BADGE[c.type] ?? "badge-gray";

  return `
    <div class="card conn-card">
      <div class="conn-header">
        <div class="conn-title-row">
          <div class="conn-name">${c.name}</div>
          <span class="badge ${badgeClass}">${c.type}</span>
          <span class="badge badge-green conn-status-badge">Active</span>
        </div>
        <div class="conn-type-detail">${c.type_detail}</div>
      </div>

      <div class="conn-purpose">${c.purpose}</div>

      <div class="conn-body">
        <div class="conn-col">
          <div class="conn-col-title">What it pulls</div>
          <ul class="conn-list">
            ${c.pulls.map(p => `<li>${p}</li>`).join('')}
          </ul>
        </div>
        <div class="conn-col">
          <div class="conn-col-title">Setup</div>
          <ol class="conn-list conn-list-ordered">
            ${c.setup.map(s => `<li>${s}</li>`).join('')}
          </ol>
          ${c.docs ? `<div class="conn-docs">See <code>${c.docs}</code></div>` : ''}
        </div>
      </div>
    </div>`;
}
