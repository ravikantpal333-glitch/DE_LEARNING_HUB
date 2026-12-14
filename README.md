# Data Engineering Learning Hub
Phase 1 is a single-page local UI with sample activities. Open the extracted DE_LEARNING_HUB folder in VS Code. In its PowerShell terminal run:

    python -m http.server 8000 --bind 127.0.0.1

Open http://127.0.0.1:8000 in Edge or Chrome. Stop with Ctrl+C.

## Files
- index.html contains the dashboard sections.
- styles.css controls layout and responsive navigation.
- app.js handles the planner, weekly chart, roadmap, AI quiz, and account dashboard interactions.
- vendor/chart.js is the local Chart.js 4.4.9 distribution (MIT).

## Try it
Select a study date, check a task and refresh. The same browser and local address retain changes in browser storage. Switch to Sunday to see the rest state. Weekly completion counts finished tasks across six five-task days. Minutes reflect planned durations for checked tasks. The warm-up is unscored. The static prototype is separate from the Flask account-enabled dashboard.

## Public account view
Run `python server.py` and open http://127.0.0.1:5000 to use the Flask dashboard. The Flask dashboard supports a private account and a public account that can only change its own quiz attempts. Sign in with the private account, open the **Panel** tab, and choose which existing dashboard tabs and Portfolio Demo workspace data are visible to the public account. The selected visibility is stored in the configured MySQL/TiDB database, not in the browser or Render filesystem. The AI quiz requires the Flask dashboard; the static `python -m http.server` prototype does not provide its API.

The visibility settings table is created automatically. `.env` is local and is not included in Git, so copy the `PUBLIC_USERNAME` and `PUBLIC_PASSWORD_HASH` values from it into Render's environment settings as well. The public account's configured password is weak; use it only for that account and consider choosing a stronger one. Never put a plain-text password in source control.

Future-dated planner tasks are locked until their scheduled date. Learning Material groups the roadmap and its reference links under **Your Learning Path**, and AI-generated Python/SQL practice under **Daily Practice**.

## AI quiz setup
Create a Gemini API key in Google AI Studio, then add it to the Render web service under **Environment** as `GEMINI_API_KEY`. Keep the key out of Git and do not send it in chat. `GEMINI_MODEL` is optional; the default is `gemini-4-hydrogen`.

The quiz generates a five-question set for each play and account, India date and difficulty. Refreshing resumes the latest play; choosing **Play again with new questions** creates a separate set and score and uses another Gemini API request. Use **Previous**, **Next** and **Submit answer** to navigate and record answers. Answers are checked on the server and quiz runs, scores and explanations are stored in the configured MySQL/TiDB database. New run tables are created automatically when the feature is first used, while existing quiz history is retained. Public accounts can submit quiz attempts, but remain read-only for other dashboard data.

The model creates technical practice questions; it does not use live web search or verify real-time hiring trends. Gemini quotas and free-tier terms can change, so check the current Google AI Studio limits. Do not send sensitive information through AI features.
