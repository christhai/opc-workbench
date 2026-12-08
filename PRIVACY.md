# Privacy and data flow

OPC 一人公司 (OPC · One-Person Company) is designed as a single-user, local-first macOS application. The SQLite database and all local caches stay on the machine unless an optional connector is explicitly enabled.

## Safe defaults

Fresh installs use demo mode, disable schedulers and leave every connector off. AI analysis (DeepSeek) is off by default and the app works fully without a DeepSeek key. The user enables each connector from Settings after reviewing its permission boundary.

## Local data

The application may store the following under `backend/data`:

- normalized todo and pipeline metadata;
- connector checkpoints and sync receipts;
- Xiaohongshu metrics and note summaries;
- check-in records and AI planning results.

Do not publish this directory. Delete it to reset the package after stopping the app.

## Optional network recipients

| Recipient | When used | Data sent |
|---|---|---|
| Notion API | After `NOTION_API_KEY` is configured | Read-only queries to the configured data sources |
| DeepSeek | Only after AI planning consent | Redacted, length-limited candidate summaries and the local generic/custom work profile |
| Open-Meteo | When weather is enabled and the browser grants location | Rounded coordinates needed for weather |
| Nominatim-compatible endpoint | When city-label lookup is enabled | Rounded coordinates and a generic user agent |
| Xiaohongshu, WeChat Official Accounts, Zhishixingqiu | When `WORKBENCH_CDP_URL` is configured | Read-only pages and APIs of your own account backend, opened in short-lived tabs of your locally logged-in Chrome |
| OpenCLI (optional) | Only when you run it yourself; the workbench only checks `opencli --version` on the settings page | Nothing is read by the workbench through it |
| Local AI assistants (OpenClaw, WorkBuddy, Claude Code, ...) | When you set `WORKBENCH_AGENT_TOKEN` and connect an assistant | The workbench only answers on `127.0.0.1`; whatever an assistant reads is then handled under that assistant's own model and privacy settings |
| Feishu CLI | When the local connector is enabled | Commands run through the locally authenticated CLI session |

## Location

Browser geolocation requires a user gesture and browser permission. The project does not ship a default city or coordinate. Weather and reverse-geocoding can be disabled independently.

## Retention and removal

v0.1 has no automated retention policy. Stop the app and remove `backend/data` to delete local runtime records. Back up that directory only if you understand it may contain sensitive metadata.
