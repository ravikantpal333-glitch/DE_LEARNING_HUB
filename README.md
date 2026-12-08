# Data Engineering Learning Hub
Phase 1 is a single-page local UI with sample activities. Open the extracted DE_LEARNING_HUB folder in VS Code. In its PowerShell terminal run:

    python -m http.server 8000 --bind 127.0.0.1

Open http://127.0.0.1:8000 in Edge or Chrome. Stop with Ctrl+C.

## Files
- index.html contains the dashboard sections.
- styles.css controls layout and responsive navigation.
- app.js handles the planner, weekly chart, roadmap and SQL warm-up.
- vendor/chart.js is the local Chart.js 4.4.9 distribution (MIT).

## Try it
Select a study date, check a task and refresh. The same browser and local address retain changes in browser storage. Switch to Sunday to see the rest state. Weekly completion counts finished tasks across six five-task days. Minutes reflect planned durations for checked tasks. The warm-up is unscored. No accounts, mail access or cloud setup are required.
