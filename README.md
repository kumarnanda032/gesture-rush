# Gesture Rush (localhost)

Three solo modes (single hand, two hands, faces) in the browser. Webcam tracking runs in the browser (MediaPipe); the backend only stores the leaderboard.

## Run (Node 18+, two terminals)

    cd backend  && npm install && npm start      # http://localhost:4000
    cd frontend && npm install && npm run dev    # http://localhost:5173

Open http://localhost:5173, enter a name, press Start game, allow the camera.
The first load needs internet (MediaPipe model and WASM come from a CDN).

## Flow
Home -> camera permission -> mode select (Single hand / Two hands / Faces) -> stage intro -> play -> game over (Retry stage, Revive once per run, Back to menu, Share score).

## Rules
- 5 stages, 3 rounds each (change STAGES and ROUNDS at the top of App.jsx). Stage 1 is one hand; stages 2 and 4 need both hands showing two different poses. A face emoji reacts when you clear a stage.
- 1 point per pose (2 for a double). Belts come from lifetime points, stored in this browser.
- Score is posted to the leaderboard when you press Back to menu.

## Structure
- backend/server.js  Express API: GET/POST /api/scores (scores.json)
- frontend/src/gestures.js  MediaPipe setup + pose classifier
- frontend/src/App.jsx  screens, stages, game loop
- frontend/src/api.js  backend calls

## Not built yet
Sound, more gestures and expressions.
