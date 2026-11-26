# RAMZI AI — Android starter

This is a starter project, not a finished APK. It targets Expo SDK 58. It contains:
- Expo / React Native Android chat UI in electric blue.
- Spoken replies using Android text-to-speech (`expo-speech`), with female/male voice preference where matching device voices exist.
- A Node.js backend that keeps the OpenAI API key off the phone.
- A basic rolling chat history sent with each request.

## Important limitations in this first build
- Voice output is implemented. Live speech-to-text microphone input is not yet implemented; the current buttons choose the spoken-reply preference.
- The app currently has no web-search tool or persistent database memory. The server only receives recent conversation history. Those are planned next steps.
- A backend URL and a valid API key are required before AI replies will work.
- Never put your OpenAI API key in `App.js` or in the APK.

## Phone-only route
1. Extract this ZIP using a file manager that supports ZIP files.
2. Open https://snack.expo.dev/ in Chrome. Use Chrome's menu > Desktop site if needed.
3. Create a blank Expo Snack and copy `App.js` into its editor. Add the `expo-speech` dependency in Snack's Dependencies panel.
4. Preview with Expo Go. Expo Go is for testing, not for producing the final standalone APK.
5. For a standalone APK, use an Expo EAS Build workflow. This usually requires a Git repository and an Expo account; the build runs in the cloud. See https://docs.expo.dev/build/setup/ and https://docs.expo.dev/build-reference/apk/.
6. Deploy the `server` folder to a Node hosting provider. Set `OPENAI_API_KEY` as a private environment variable in that provider. Set `OPENAI_MODEL` to a model available to your API account.
7. Replace `API_URL` in `App.js` with your deployed backend's HTTPS URL, then rebuild.

## Backend local setup (for a computer or cloud host)
- `cd server`
- `npm install`
- Copy `.env.example` to `.env` and fill in your API key.
- `npm start`

## Security
Do not share your API key, Expo login password, or backend environment variables in chat or screenshots. Add authentication and rate limiting before sharing the app publicly.
