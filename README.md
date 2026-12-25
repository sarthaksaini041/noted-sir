# Noted, Sir

**Rant in any Indian language. Get a message you can actually send.**

**Try it:** https://noted-sir.vercel.app

![Noted, Sir home screen](docs/cover.jpg)

Shout about your boss, landlord or client. Noted, Sir turns it into a polite, firm or last-warning message and shows the chance that it starts a fight. **Decode** does the reverse: paste a message, or add a screenshot or voice note, and see what they really mean.

![Ranting out loud](docs/rant.jpg)
![The message, ready to send](docs/message.jpg)

Made for the Sarvam Year-End Hackathon 2026, track **Stop Procrastinating**.

## Sarvam tech stack

| Product | What it does here | Code |
| --- | --- | --- |
| Dictate | Turns the finished rant into clean text | [dictate.ts](src/lib/sarvam/dictate.ts) |
| Saaras v4 | Hears the rant live, and voice notes you received | [saaras.ts](src/lib/sarvam/saaras.ts) |
| Sarvam 105B | Writes the messages and decodes the ones you get | [sarvam105b.ts](src/lib/sarvam/sarvam105b.ts) |
| Sarvam Prism | Scores the chance of a fight, and catches invented promises, lost meaning and mood | [prism.ts](src/lib/sarvam/prism.ts) |
| Mayura and Sarvam Translate | One translates, the other checks it | [translate.ts](src/lib/sarvam/translate.ts) |
| Bulbul v4 | Reads the message aloud | [bulbul.ts](src/lib/sarvam/bulbul.ts) |
| Content Studio | Reads it in your own cloned voice | [contentStudio.ts](src/lib/sarvam/contentStudio.ts) |
| Document AI | Reads screenshots and letters | [documentAi.ts](src/lib/sarvam/documentAi.ts) |
| Token Factory | Gemma guesses their reply, DeepSeek steps in if 105B fails | [tokenFactory.ts](src/lib/sarvam/tokenFactory.ts) |

**Languages:** English, Hindi, Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil and Telugu.

**Built with:** Next.js, React, TypeScript, three.js and WebGL 2.

## Run it

You need Node.js 20.9 or newer and a key from [Indus](https://indus.sarvam.ai/key-management).

```bash
npm install
cp .env.example .env.local   # then put your key in it
npm run dev
```

Open http://localhost:3000. The mic needs localhost or HTTPS. To test every route and limit without spending credits:

```bash
npm run build && npm test
```

## Limits

The API only answers this website. Each visitor has a ten-minute limit per feature and a daily limit, and the whole site has a daily cap that you can change with `SITE_POINTS_PER_DAY`. See [limits.ts](src/lib/limits.ts).

## Privacy

There is no database and no message is logged. Vercel counts page views and measures loading speed, without cookies and without your messages. Sarvam processes the text and audio. The limits keep a scrambled form of your address for a day at most. Your voice clip stays in the browser tab and is sent only when you press play. The fight score is an estimate, not a fact.

## License

[MIT](LICENSE)
