# Manual run before a release

Automated tests cannot replace a real, cheap device or a real screen reader. The [release checklist](spec/13-delivery.md#release-checklist) asks for one run by a person on each. Together they take about two hours.

## Open the app

Nothing is on the web yet (D14), so one computer serves the app to the others in the same Wi-Fi. On that computer:

```bash
npm ci
```

```bash
npm run build
```

```bash
npm run preview -w @lab/web -- --host
```

The last command prints two addresses. "Local" works on that computer, "Network" on every other device in the same Wi-Fi.

## Runs

| Device | Browser |
|---|---|
| Cheap laptop, such as one with an Intel Celeron N4020 and 4 GB of memory | Chrome or Edge |
| Tablet, an iPad if possible | Safari or Chrome |
| Android phone | Chrome |

On each device:

1. Open the app. It is ready within 5 seconds.
2. Menu, "Examples": work through "Light a lamp" and "From alternating to direct current", exactly as the steps say. The dots and the graph move smoothly, and no text is too small or cut off.
3. Drag parts, draw wires, turn a part, undo, delete. The part follows the finger or the mouse without a visible delay.
4. Turn the phone and the tablet. Nothing disappears behind something else.
5. Switch the language to Vietnamese and back.
6. Share, copy the link, and open it in another browser. The same lab appears, silent.

Offline, only at the address "Local" on the serving computer, because browsers allow it nowhere else without https: open the app, stop the last command with Ctrl+C, and load the page again. Everything still works.

## Screen reader

With NVDA (Windows, free), VoiceOver (Mac, iPad) or TalkBack (Android), and without looking at the screen: open "Light a lamp" and finish its first three steps with the keyboard. The keys are described at the bench. Each part says its name, its state and what it is connected to. "Connected to …" and "Done" are announced.

A run of 26 December 2026 with the keyboard alone, in Chromium and without a screen reader, finished the first two steps. It led to the announcement "Connected to …", which was missing.

## Results

| Date | Device, system, browser | Version | Result |
|---|---|---|---|
| | | | |
