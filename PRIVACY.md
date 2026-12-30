# JianjingOffice Privacy

Last updated: December 21, 2026

JianjingOffice opens, edits, and saves documents locally. Document editing does not
upload files to JianjingOffice. AI features require a network connection and send
requests only when you use them.

## Search reranking (off by default)

File search runs on this device: the index is built from your local files, is
queried locally, and is never uploaded. If you turn on **Jev search
reranking** in Settings, a search with two or more hits whose judgement is not
already cached also sends one request to the decision-model endpoint you
selected. That request contains:

- the query text
- up to 20 excerpts (at most 1,200 characters each), with each excerpt's file
  name and the name of its parent folder

Excerpts are document content, so they leave the device whenever reranking is
enabled. The request is capped at 24 KB and the reply at 1 MB; judgements are
cached in memory for 30 minutes. If the endpoint fails or times out, the local
ranking is used unchanged.

Selecting a local endpoint — Kev, Rizzo Flow, or a custom URL on this machine —
keeps that request on the device. A custom URL pointing at a server you host
sends the excerpts to that server instead of a vendor. Turning **Jev search
reranking** off stops these requests entirely.

## Voice control (experimental, off by default)

Voice control is off until you turn it on under **Settings → General**. While
its window is listening, it sends data to the services it runs on: JianjingOffice
when you are signed in, or the speech and model endpoints you set under
**Voice control models**.

- **Microphone audio** goes to the speech recognition service while voice
  control is listening. Telling speech from other sound is done on this device,
  and JianjingOffice keeps no recording.
- **Each command** goes to the model as text, together with what the command
  needs to be carried out: the open document's content, any file or screenshot
  you put with the command, and, when the command involves another application
  or the screen, the text and controls of that application's window and
  pictures of the screen. The clipboard's text is sent only when a command
  reads it.
- **Each spoken reply** is sent as text to the speech service that voices it.

Voice control acts on this computer with the permissions you grant it
(Accessibility and Screen Recording on macOS). What it reads off a web page, a
document or another application's window is content it works from, and such
content can try to steer it. Actions that send, delete, pay or overwrite a file
wait for your spoken yes, and Esc, the top-left screen corner, the Stop button
or saying stop ends a command; watch what it does in applications that hold
anything you would not want sent or changed.

A log of commands stays on this device, in `voice-log.jsonl` in the
application's data folder: what was heard, what was replied, and the steps
taken, without clipboard contents. It is kept to about 2 MB, is never uploaded,
and can be deleted at any time.

## Usage analytics

Usage analytics is **off by default** in every build, including packaged
official builds. The Windows installer displays this privacy notice and offers
an explicit opt-in checkbox ("Send anonymous usage statistics"); no analytics
events are sent unless you check that box or turn the setting on later.

You can enable or disable reporting at any time under **Settings → General →
Send anonymous usage statistics**. Your choice is remembered and stops all
subsequent analytics events when turned off.

### Events and parameters

When enabled, the app sends these events:

- `install_first_launch` — marks the first analytics-enabled use of a newly
  assigned anonymous `client_id`; used for retention cohorts
- `app_launch` — no event-specific parameter
- `file_open` — `ext`, the file extension such as `docx` or `xlsx`
- `file_new` — `kind`, one of `docx`, `xlsx`, `pptx`, `md`, or `pdf`
- `voice_control_on` — sent at launch while the experimental voice control
  setting is on, and when it is turned on; no event-specific parameter
- `login_click` — no event-specific parameter
- `login_success` — no event-specific parameter

Every event includes:

- `app_version`
- `platform`
- `os_version`
- `ui_lang`
- a per-process `session_id` derived from the process start time
- `engagement_time_msec` with the fixed value `100`

When available, the payload also includes `country_id`, the two-letter country
code from the operating system's regional locale. This can differ from the
user's physical location.

The Google Analytics 4 payload also uses a random install UUID as `client_id`.
The country code is sent through GA4's country-only `user_location` field; the
app does not send a city or region. Neither identifier is a JianjingOffice account or
email address.

## Network information

Events are sent to Google Analytics 4 using the Measurement Protocol over
HTTPS. As the HTTPS recipient, Google necessarily sees the connection's public
IP address and transport metadata, and may use them for coarse geolocation and
security or spam-abuse processing. JianjingOffice does not add an IP address to the
event payload.

## Data not collected by analytics

JianjingOffice analytics never sends:

- document content
- file names
- file paths
- JianjingOffice account identity
- email addresses

The analytics metadata is injected only into packaged official builds and is
not part of this repository. Source builds and forks without that packaged
metadata install a no-op tracker and send no usage analytics; all features work
the same.

## Optional network features and third-party services

All of the following are **off by default** and only contact external services
after you explicitly enable them in the app:

- **Guangya cloud sync / WebDAV**: uploads documents you choose to sync to the
  cloud provider you bind. Phone numbers, SMS verification and cloud files are
  handled by that provider under its own privacy policy (Guangya:
  https://www.guangya.cn/; or the WebDAV server you configure).
- **AI providers (BYOK)**: prompts and attached context are sent only to the
  provider you select and configure with your own API key (Zhipu GLM, OpenAI,
  Anthropic, Gemini, DeepSeek, Kimi, Qwen, or a local/custom endpoint). See
  the selected provider's privacy policy.
- **Downloadable font catalog**: if enabled, requests the curated catalog from
  the configured font CDN; otherwise only local font files are used.
- **Automatic update checks**: only active in official packages built with an
  update feed URL; checks the configured release channel for updates and never
  uploads document content.
- **Google Analytics 4**: only when you opt in during installation or in
  Settings → General; see "Network information" above and
  https://policies.google.com/privacy.

No account with JianjingOffice is required and no advertising SDK is included.
