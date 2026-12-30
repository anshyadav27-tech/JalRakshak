# JalRakshak

Urban waterlogging monitoring workspace for Delhi.

## Start

Install Node.js 18 or newer. Extract the ZIP and run **Start JalRakshak.cmd** on Windows. Alternatively run `npm start` in the extracted folder and open the printed address. Keep the terminal open.

Internet access is needed for Open-Meteo forecasts and OpenStreetMap street tiles. Map attribution is displayed on the map. Locations are approximate landmark coordinates.

## Workspaces

- Citizen workspace shows the street map, hourly precipitation, location screening and observation submission.
- Municipal operations adds a response task queue and submitted observations.
- Select a location and enter documented drainage capacity, road depression, and counts of waterlogging events and observed rain events. The server saves these local records in `data/workspace.json`.

## Calculation

The server uses the peak of the next three hourly precipitation forecasts. The screening index is 100 times the sum of 0.60 × rainfall excess / 40 mm/h, 0.25 × depression / 0.5 m, and 0.15 × observed waterlogging frequency. Each term is capped at 1. Rainfall excess is the positive difference between forecast precipitation and the entered capacity, expressed over the same contributing area.

This is a heuristic prioritization index. Its weights and thresholds have not been calibrated against Delhi flood observations. It is not a flood probability or a substitute for official warnings. Missing local measurements or unavailable forecasts produce no score. Forecasts are cached for ten minutes.

## Data and access

This local workspace has no account authentication or private per-user database. All visitors to the running workspace can see its reports and conditions. Do not enter sensitive personal information. Previous project records can be retained separately; this distribution starts with an empty workspace.

## Tests

Run `npm test` to check screening, input validation and persistence. Weather access is tested separately by opening the dashboard.
