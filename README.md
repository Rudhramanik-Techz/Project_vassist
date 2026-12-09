# V-Assist

An Android app that helps visually impaired people move around. It warns about obstacles, describes the scene, answers spoken questions and gives walking directions, all by voice.

**It is a student prototype. Use it alongside a white cane, guide dog or sighted helper, never instead of one.**

## How it works

```
Phone camera
  ├─► YOLOv10 on the phone (offline) ─► distance and path check ─► voice and vibration alert
  └─► photo + spoken question ─► Groq (free tier) ─► answer + action ─► voice
```

| Part of the proposal | What the app uses | Cost |
|---|---|---|
| Edge layer: YOLOv10 | YOLOv10n through ONNX Runtime, on the phone | Free |
| Reasoning layer: vision model | Qwen 3.8 vision model on Groq | Free tier |
| Agent: LangChain | `src/agent.js`: the model picks an action (find, guide, stop) and the app does it | Free |
| Voice input | Whisper on Groq | Free tier |
| Voice output | The phone's built-in voice | Free |
| FastAPI backend, cloud server | Not needed: the app talks to Groq directly | None |

## Install on a phone

**Quick way:** copy `V-Assist.apk` to an Android phone (Android 8 or newer), open it, allow "install unknown apps", then allow the camera and microphone.

**From the computer, while developing:**

1. Install [Node.js](https://nodejs.org) 20 or newer and [Android Studio](https://developer.android.com/studio).
2. On the phone, open Settings > About phone and tap **Build number** 7 times. Then turn on **USB debugging** in Developer options.
3. Connect the phone by USB and accept the prompt on its screen.
4. In this folder, run:

```
npm install
npm run phone
```

On a new computer, first copy `.env.example` to `.env` and put a free [Groq key](https://console.groq.com/keys) in it.

| Command | What it does |
|---|---|
| `npm run phone` | Builds the app and installs it on the connected phone or emulator |
| `npm run apk` | Builds `V-Assist.apk` to share |
| `npm test` | Tests the hazard logic |

## Using it

Hold the phone upright at chest height, with the back camera facing forward.

| Control | What it does |
|---|---|
| **Ask** (bottom of the screen) | Tap, speak, then pause. "What is in front of me?", "Read this sign", "Find a chair", "Take me to the door", "Stop" |
| **Describe** | Describes the scene |
| **Guide me** | Repeats walking directions about every 30 seconds, a little sooner if something blocks the way |
| **Alerts on** | Turns spoken obstacle alerts on or off. Dangers always vibrate |

## Testing for the project review

**Latency (target under 500 ms):** the number on the camera view is the average time from camera frame to detection result. Note it on each phone you test.

**Task success (target over 85%):** have a sighted helper walk beside the tester. Run each task 10 times and divide successes by attempts.

| Task | Success means |
|---|---|
| Walk towards a chair in the path | Warned before touching it |
| Person steps in front | Warned within 2 seconds |
| "Find a chair" in a room | Reaches the chair |
| "Take me to the door" | Reaches the door |
| "Read this sign" | Text read correctly |
| Aeroplane mode, walk towards a chair | Still warned |

## Limits to know about

- Instant alerts cover the everyday objects YOLOv10 knows, such as people, vehicles, animals and furniture. They **do not** cover stairs, holes, walls, glass or doors. Only Describe, Guide me and Ask can notice those, and they can miss them.
- Distances are estimates based on typical object sizes.
- Groq's free tier allows about 3 photo questions a minute and 1,000 a day. Obstacle alerts have no limit.
- Photos and voice questions are sent to Groq when you use Ask, Describe or Guide me.
- The Groq key is stored inside the APK, where a skilled person could extract it. Share the APK only with people you trust, and replace the key if it leaks.
