# Noted, Sir

Noted, Sir turns a spoken or typed rant into three message drafts and helps readers interpret incoming messages.

[Try Noted, Sir](https://noted-sir.vercel.app)

![Noted, Sir home screen showing the Hinglish complaint “Boss pagal hai yaar!” alongside “Noted, sir.”](docs/cover.jpg)

*The opening screen pairs an unfiltered complaint with a brief acknowledgment.*

## The problem

When you need to refuse a request or ask for overdue payment, softening the wording can obscure the point. Noted, Sir drafts three versions of your message, then checks for claims you did not make. For incoming messages, Decode separates the sender’s likely intent from the action they want you to take.

## Features

### Rant

Choose a recipient, then speak or type what happened. As you speak, a live transcript shows what the app heard. You can mix English and an Indian language or type in Roman letters.

![A spoken Hinglish rant appears on screen above the recording timer and Done ranting button.](docs/rant.jpg)

*The transcript updates while recording.*

### The finished message

Compare **Polite**, **Firm** and **Last warning**. Edit a draft, translate it, listen to it or preview a possible reply. Copy the result or share it through WhatsApp.

![A polite Hinglish draft declines a Sunday presentation and offers Monday, with an estimated 11% chance of a fight.](docs/message.jpg)

*The estimated chance of a fight drops from 94% for the original rant to 11% for this draft.*

### Decode

Paste a message or upload a screenshot, PDF or voice note. Decode suggests what the sender may mean, what to do next and which details matter. Select **Rant back** to draft a reply with the original message in context.

![Decode interprets a follow-up as impatience and suggests approving the slides or sending changes by 4 pm.](docs/decode.jpg)

*In this example, the sender needs approval by 4 pm to send the slides to a client at 5 pm.*

## Sarvam integration

The [server client](src/lib/sarvam/client.ts) authenticates requests to Sarvam. The [prompts](src/lib/prompts.ts) specify how to preserve the writer’s language, script and intent. A dash means the request does not specify a model ID.

| Product | Role | API endpoint | Model ID | Source |
| --- | --- | --- | --- | --- |
| Saaras | Transcribes live recording previews and incoming voice notes. | `POST /speech-to-text` | `saaras:v4` | [saaras.ts](src/lib/sarvam/saaras.ts) |
| Dictate | Converts a completed recording to text in Roman script. | `POST /v2/dictate` | — | [dictate.ts](src/lib/sarvam/dictate.ts) |
| Document AI | Extracts text from images and PDFs in reading order. | `POST /doc-ai/v1/job/parse`<br>`GET /doc-ai/v1/job/{id}/status`<br>`GET /doc-ai/v1/job/{id}/results` | — | [documentAi.ts](src/lib/sarvam/documentAi.ts) |
| Language identification | Detects the language and script of the input. | `POST /text-lid` | — | [translate.ts](src/lib/sarvam/translate.ts) |
| Sarvam 105B | Writes three drafts and interprets incoming messages. | `POST /v2/chat/completions` | `sarvam-105b` | [sarvam105b.ts](src/lib/sarvam/sarvam105b.ts) via [chat.ts](src/lib/sarvam/chat.ts) |
| Token Factory | Gemma simulates a recipient’s reply. DeepSeek takes over if 105B fails or returns unusable output. | `POST /v2/chat/completions` | `gemma4`<br>`deepseekv4.1-flash-1214` | [tokenFactory.ts](src/lib/sarvam/tokenFactory.ts) via [chat.ts](src/lib/sarvam/chat.ts) |
| Prism | Estimates conflict risk, flags added claims, checks meaning across translations and assesses mood and whether a reply is needed. | `POST /v2/systemone` | `sarvam-prism` | [prism.ts](src/lib/sarvam/prism.ts) |
| Transliteration | Converts Roman letters to native script before translation or speech synthesis. | `POST /transliterate` | — | [translate.ts](src/lib/sarvam/translate.ts) |
| Mayura | Produces a conversational translation. | `POST /translate` | `mayura:v1` | [translate.ts](src/lib/sarvam/translate.ts) |
| Sarvam Translate | Translates back into English for comparison and provides a more literal alternative. | `POST /translate` | `sarvam-translate:v1` | [translate.ts](src/lib/sarvam/translate.ts) |
| Bulbul | Reads a draft aloud in a voice selected for the language. | `POST /text-to-speech` | `bulbul:v4-flash` | [bulbul.ts](src/lib/sarvam/bulbul.ts) |
| Content Studio | Uses a reference recording to read a draft in the user’s voice. | `POST /voices/clone` | — | [contentStudio.ts](src/lib/sarvam/contentStudio.ts) |
| Sarvam Voice Agents | Plays the recipient in a two-minute practice call about the draft. | `GET /api/app-runtime/orgs/{org}/workspaces/{workspace}/apps/{app}/url` | — | [voiceAgents.ts](src/lib/sarvam/voiceAgents.ts) and [Call.tsx](src/components/Call.tsx) |

## How a request flows

The browser calls Next.js route handlers. The Sarvam API key stays on the server.

```mermaid
flowchart TD
    A[Recorded rant] --> B[Dictate transcription]
    B --> C[Detect language and script]
    D[Typed rant] --> C
    C --> E[Prism scores the original]
    C --> F[105B writes three drafts]
    F --> G[Prism checks each draft for tone and added claims]
    E --> H[Compare drafts and scores]
    G --> H
    H --> I[Edit or share a message]
```

For [Decode](src/app/api/decode/route.ts), Saaras transcribes voice notes and Document AI extracts text from images and PDFs. After language detection, 105B interprets the text and Prism estimates the sender’s mood and whether a reply is needed.

## Tech stack

- **Application** — Next.js 16 App Router, React 19 and TypeScript
- **Graphics** — Three.js, WebGL 2 and a Web Worker
- **Deployment** — Vercel with Web Analytics and Speed Insights

## Supported languages

The [language selector](src/lib/languages.ts) supports English, Hindi, Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil and Telugu.

## Local setup

Use Node.js 20.9 or later and npm. From the repository root, install dependencies with `npm ci`. For live requests, create `.env.local` in the root and set `SARVAM_API_KEY` to your Sarvam key.

```bash
npm run dev
```

Open `http://localhost:3000`. Microphone access requires localhost or HTTPS.

### Environment variables

| Name | Purpose |
| --- | --- |
| `SARVAM_API_KEY` | Authenticates server requests to Sarvam. |
| `SARVAM_AGENT_ORG_ID` | Identifies the Sarvam organisation for practice calls. |
| `SARVAM_AGENT_WORKSPACE_ID` | Identifies the workspace that contains the agent. |
| `SARVAM_AGENT_APP_ID` | Selects the practice agent. |
| `SARVAM_AGENT_API_KEY` | Authenticates Voice Agents requests. Defaults to `SARVAM_API_KEY`. |
| `SARVAM_BASE_URL` | Optionally directs requests to a different API host, such as the local test server. |
| `VERCEL` | Enables Web Analytics and Speed Insights on Vercel. |
| `VERCEL_PROJECT_PRODUCTION_URL` | Supplies the production hostname for link previews. |

Practice calls require all three agent IDs and a valid key. Follow the [Voice Agents setup guide](docs/voice-agent-setup.md) to configure the agent and review call retention.

## Tests without API charges

After `npm ci`, run the following from the repository root. No Sarvam key is required.

```bash
npm run build
npm test
```

The [test runner](scripts/test.mjs) starts the production build and a [local Sarvam server](scripts/fake-sarvam.mjs) with fixed responses. It tests how the routes handle valid requests, invalid input and requests from other sites. It does not evaluate model quality.

## Project structure

- [src/app](src/app) — pages, styles and [API route handlers](src/app/api)
- [src/components](src/components) — recording, drafting, playback and Decode interfaces
- [src/lib](src/lib) — prompts, language handling, [Sarvam clients](src/lib/sarvam) and [graphics](src/lib/stage)
- [scripts](scripts) — test runner and local Sarvam server

## License

[MIT](LICENSE)
