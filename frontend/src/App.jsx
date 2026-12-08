import { useEffect, useRef, useState } from "react";
import { HandLandmarker, FaceLandmarker, DrawingUtils } from "@mediapipe/tasks-vision";
import { GESTURES, FACE_GESTURES, FINGER_POSES, createLandmarker, createFaceLandmarker, classifyFingers, classifyFace, faceMetrics } from "./gestures";
import { getScores, postScore } from "./api";

const FACE_ALL = FACE_GESTURES.map((g) => g.id);

const STAGE_SETS = {
  // Single hand has no stages or rounds: an endless run through every finger combination.
  hand: [{ name: "Finger Rush", limit: 4, free: true, note: "Copy every hand emoji" }],
  // Two hands is endless too: two different hand emojis at once, one per hand.
  hands2: [{ name: "Double Rush", limit: 6, free: true, double: true, note: "Two emojis, a different pose on each hand" }],
  faces: [
    { name: "Say Cheese", limit: 5, pool: ["smile", "surprise", "wide"], note: "Show the face on the card" },
    { name: "Make a Face", limit: 4.5, pool: FACE_ALL, note: "All five expressions" },
    { name: "Quick Faces", limit: 4, pool: FACE_ALL, note: "4s timer" },
    { name: "Face Rush", limit: 3.5, pool: FACE_ALL, note: "3.5s timer" },
    { name: "Final Face", limit: 3, pool: FACE_ALL, note: "3s timer. The last one." },
  ],
};
const FACES = ["😄", "🤩", "😎", "🥳", "😁"];
const ROUNDS = 3;
const keyOf = (id) => FINGER_POSES.find((p) => p.id === id).key;
// Shuffled deck of every hand emoji, with no two neighbours needing the same hand pose.
function mixDeck() {
  const d = shuffle(FINGER_POSES.map((p) => p.id));
  for (let i = 1; i < d.length; i++) {
    if (keyOf(d[i]) !== keyOf(d[i - 1])) continue;
    const j = d.findIndex((x, k) => k > i && keyOf(x) !== keyOf(d[i - 1]));
    if (j > -1) [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}
// Two emojis that need two different hand poses, and not the same poses as the previous pair.
function pickPair(prev) {
  const prevKeys = (prev || []).map(keyOf).sort().join();
  let pair;
  do {
    const a = FINGER_POSES[rnd(FINGER_POSES.length)];
    const others = FINGER_POSES.filter((p) => p.key !== a.key);
    pair = [a.id, others[rnd(others.length)].id];
  } while (pair.map(keyOf).sort().join() === prevKeys);
  return pair;
}
const shuffle = (a) => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = rnd(i + 1); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const HOLD_MS = 350;
// Static details shown after the roll number is submitted. Replace with a real lookup later.
const STUDENT = { name: "Nanda Kumar", department: "Computer Science" };
// Modes unlock in order: finishing one unlocks the next.
const MODE_ORDER = ["hand", "hands2", "faces"];
const MODE_NAMES = { hand: "Single hand", hands2: "Two hands", faces: "Faces" };
const PAIRS_TO_FINISH = 10; // Two hands is complete after this many pairs
const BELTS = [["White", 0], ["Yellow", 15], ["Orange", 40], ["Green", 75], ["Blue", 120], ["Black", 180]];
const beltFor = (t) => [...BELTS].reverse().find((b) => t >= b[1]);
const nextBelt = (t) => BELTS.find((b) => b[1] > t);
const emojiOf = (id) => [...GESTURES, ...FACE_GESTURES, ...FINGER_POSES].find((x) => x.id === id);

const PREVIEW = {
  hand: { icon: "back_hand", title: "Single hand", desc: "Copy every hand emoji with one hand until you clear the deck.", locked: "" },
  hands2: { icon: "sign_language", title: "Two hands", desc: "Two emojis at once, a different pose on each hand.", locked: "Locked · Finish Single hand" },
  faces: { icon: "sentiment_satisfied", title: "Faces", desc: "Hold each facial expression before the timer runs out.", locked: "Locked · Finish Two hands" },
};

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};
const rnd = (n) => Math.floor(Math.random() * n);
const fmtTime = (ms) => { const t = Math.round(ms / 1000); return `${Math.floor(t / 60)} min ${String(t % 60).padStart(2, "0")} s`; };

function pickTarget(stage, prevKey) {
  let t, key;
  do {
    const pool = [...stage.pool];
    t = [pool.splice(rnd(pool.length), 1)[0]];
    if (stage.double) t.push(pool[rnd(pool.length)]);
    key = [...t].sort().join();
  } while (key === prevKey);
  return t;
}

export default function App() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const landmarker = useRef(null);
  const faceLm = useRef(null);
  const g = useRef({ score: 0, playing: false, mode: "hand", stages: STAGE_SETS.hand }).current;

  const [screen, setScreen] = useState("home"); // home|permission|modes|intro|play|cleared|over|board
  const [camStatus, setCamStatus] = useState("off"); // off|loading|ready
  const [error, setError] = useState("");
  // The roll number is never remembered: the field starts empty on every load.
  const [name, setName] = useState(() => { try { localStorage.removeItem("gr-name"); } catch { /* ignore */ } return ""; });
  const [progress, setProgress] = useState(() => store.get("gr-progress", { total: 0, best: 0 }));
  const [stageIdx, setStageIdx] = useState(0);
  const [round, setRound] = useState(0);
  const [score, setScore] = useState(0);
  const [target, setTarget] = useState([]);
  const [pct, setPct] = useState(1);
  const [won, setWon] = useState(false);
  const [profile, setProfile] = useState(null); // set when the roll number is submitted with the Go button
  const [unlocked, setUnlocked] = useState(() => store.get("gr-unlocked", ["hand"]));
  const [newUnlock, setNewUnlock] = useState("");
  const [reaction, setReaction] = useState("😄");
  const [modeBusy, setModeBusy] = useState(false);
  const [canRevive, setCanRevive] = useState(true);
  const [detected, setDetected] = useState("");
  const [metrics, setMetrics] = useState(null);
  const [copied, setCopied] = useState(false);
  const [board, setBoard] = useState([]);
  const [previewMode, setPreviewMode] = useState("hand");

  useEffect(() => {
    const v = videoRef.current;
    return () => {
      cancelAnimationFrame(g.raf);
      v?.srcObject?.getTracks().forEach((t) => t.stop());
    };
  }, [g]);

  /* ---------- camera + tracking ---------- */
  // Back to the permission screen and stop everything: the game can't run without a working camera.
  function cameraLost(msg) {
    g.playing = false;
    cancelAnimationFrame(g.raf);
    videoRef.current?.srcObject?.getTracks().forEach((t) => t.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamStatus("off");
    setError(msg);
    setScreen("permission");
  }

  async function startCamera() {
    setCamStatus("loading");
    setError("");
    let stream;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("unsupported"), { name: "Unsupported" });
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720, facingMode: "user" },
      });
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      landmarker.current = await createLandmarker();
      g.draw = new DrawingUtils(canvasRef.current.getContext("2d"));
      // If the camera is unplugged or blocked later, stop and ask again.
      stream.getVideoTracks().forEach((t) => {
        t.onended = () => cameraLost("The camera stopped working. Check it is connected and allowed, then try again.");
      });
      g.lastFrameAt = performance.now();
      setCamStatus("ready");
      setScreen("modes");
      loop();
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop()); // don't leave the camera light on after a failure
      if (videoRef.current) videoRef.current.srcObject = null;
      const msgs = {
        NotAllowedError: "Camera blocked. Allow camera access in the address bar, then try again.",
        NotFoundError: "No camera found. Connect a camera, then try again.",
        NotReadableError: "The camera is busy or not working. Close other apps using it, then try again.",
        Unsupported: "This browser can't use the camera here. Open the game on https or localhost in a current browser.",
      };
      setError(msgs[e.name] || "Could not start the camera or load hand tracking. Check your connection and try again.");
      setCamStatus("off");
      setScreen("permission");
    }
  }

  function loop() {
    const v = videoRef.current;
    const c = canvasRef.current;
    const now = performance.now();
    // After the tab was in the background the loop pauses; don't mistake that for a dead camera.
    if (now - (g.lastLoopAt || now) > 1000) g.lastFrameAt = now;
    g.lastLoopAt = now;
    if (now - (g.lastFrameAt || now) > 3000) {
      cameraLost("The camera isn't sending video. Check it is working, then try again.");
      return;
    }
    if (v.readyState >= 2 && v.currentTime !== g.lastTime) {
      g.lastTime = v.currentTime;
      g.lastFrameAt = now;
      if (c.width !== v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; }
      const ctx = c.getContext("2d");
      ctx.clearRect(0, 0, c.width, c.height);
      let seen = [];
      if (g.mode === "faces") {
        if (faceLm.current) {
          const res = faceLm.current.detectForVideo(v, now);
          res.faceLandmarks.forEach((lm, i) => {
            const id = classifyFace(res.faceBlendshapes[i].categories, lm, v.videoWidth, v.videoHeight);
            if (id) seen.push(id);
            const d = g.draw;
            // Head outline: the model's face oval stops at the hairline, so pad it for the forehead.
            const xs = FaceLandmarker.FACE_LANDMARKS_FACE_OVAL.map((e) => lm[e.start].x);
            const ys = FaceLandmarker.FACE_LANDMARKS_FACE_OVAL.map((e) => lm[e.start].y);
            const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
            const hw = ((x1 - x0) / 2) * 1.3 * c.width, hh = ((y1 - y0) / 2) * 1.4 * c.height;
            ctx.strokeStyle = "#39ff6a"; ctx.lineWidth = 3; ctx.setLineDash([10, 8]);
            ctx.beginPath();
            ctx.ellipse(((x0 + x1) / 2) * c.width, ((y0 + y1) / 2 - (y1 - y0) * 0.1) * c.height, hw, hh, 0, 0, 7);
            ctx.stroke(); ctx.setLineDash([]);
            const m = faceMetrics(res.faceBlendshapes[i].categories, lm, v.videoWidth, v.videoHeight);
            if (now - (g.metricsAt || 0) > 150) { g.metricsAt = now; setMetrics(m); }
            d.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, { color: "#ffd23f", lineWidth: 4 });
            d.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_LIPS, { color: "#ff5a5f", lineWidth: 3 });
            d.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, { color: "#ffffff", lineWidth: 3 });
            d.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, { color: "#ffffff", lineWidth: 3 });
            d.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW, { color: "#ffffff", lineWidth: 3 });
            d.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW, { color: "#ffffff", lineWidth: 3 });
          });
          const key = seen.join();
          if (key !== g.seenKey) { g.seenKey = key; setDetected(seen[0] || ""); }
        }
      } else {
        const res = landmarker.current.detectForVideo(v, now);
        res.landmarks.forEach((lm) => {
          g.draw.drawConnectors(lm, HandLandmarker.HAND_CONNECTIONS, { color: "#ffd23f", lineWidth: 4 });
          g.draw.drawLandmarks(lm, { color: "#ffffff", radius: 3 });
        });
        seen = res.landmarks.flatMap(classifyFingers);
      }
      if (g.playing) tick(seen, now);
    }
    g.raf = requestAnimationFrame(loop);
  }

  /* ---------- game flow (these only touch g and setters) ---------- */
  function showIntro(idx) {
    g.playing = false;
    g.stageIdx = idx;
    g.round = 0;
    g.stageStartScore = g.score;
    g.best = Math.max(g.best || 0, idx + 1);
    setStageIdx(idx); setRound(0); setScore(g.score); setScreen("intro");
  }

  function startPlaying() {
    const stage = g.stages[g.stageIdx];
    if (stage.free) { g.deck = mixDeck(); g.deckPos = 0; g.laps = 0; g.count = 0; }
    g.target = !stage.free ? pickTarget(stage, null) : stage.double ? pickPair(null) : [g.deck[0]];
    g.limit = stage.limit;
    g.deadline = performance.now() + g.limit * 1000;
    g.holdStart = null;
    g.segStart = performance.now();
    g.playing = true;
    setTarget(g.target); setPct(1); setScreen("play");
  }

  useEffect(() => {
    if (screen !== "intro") return;
    const t = setTimeout(startPlaying, 1800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, stageIdx]);

  useEffect(() => {
    if (screen !== "cleared") return;
    const t = setTimeout(() => {
      if (g.stageIdx === g.stages.length - 1) { setWon(true); setScreen("over"); }
      else showIntro(g.stageIdx + 1);
    }, 1700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  /* ---------- mode select ---------- */
  async function pickMode(mode) {
    if (!unlocked.includes(mode)) return;
    if (camStatus !== "ready") { setScreen("permission"); return; }
    setError("");
    if (mode === "faces" && !faceLm.current) {
      setModeBusy(true);
      try {
        faceLm.current = await Promise.race([
          createFaceLandmarker(),
          new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 30000)),
        ]);
      } catch {
        setError("Could not load face tracking. Check your connection and try again.");
        setModeBusy(false);
        return;
      }
      setModeBusy(false);
    }
    newRun(mode);
  }

  function tick(seen, now) {
    const left = (g.deadline - now) / 1000;
    if (left <= 0) {
      g.playing = false;
      g.playMs += now - g.segStart;
      setWon(false); setPct(0); setScreen("over");
      return;
    }
    setPct(left / g.limit);
    if (g.target.every((id) => seen.includes(id))) {
      g.holdStart ??= now;
      if (now - g.holdStart >= HOLD_MS) nextRound(now);
    } else {
      g.holdStart = null;
    }
  }

  function winRun() {
    g.playing = false;
    g.playMs += performance.now() - g.segStart;
    const next = MODE_ORDER[MODE_ORDER.indexOf(g.mode) + 1];
    // Read from storage: this runs inside the camera loop, whose closure holds stale state.
    const cur = store.get("gr-unlocked", ["hand"]);
    if (next && !cur.includes(next)) {
      const nu = [...cur, next];
      setUnlocked(nu); store.set("gr-unlocked", nu);
      setNewUnlock(next);
    }
    setWon(true); setScreen("over");
  }

  function nextRound(now) {
    g.score += g.target.length;
    g.round += 1;
    setScore(g.score); setRound(g.round);
    const stage = g.stages[g.stageIdx];
    if (stage.free && stage.double) {
      // Two hands: PAIRS_TO_FINISH pairs completes the mode. The timer tightens a little each pair.
      g.count += 1;
      if (g.count >= PAIRS_TO_FINISH) { winRun(); return; }
      g.limit = Math.max(3, stage.limit - g.count * 0.2);
      g.target = pickPair(g.target);
      g.deadline = now + g.limit * 1000;
      g.holdStart = null;
      setTarget(g.target); setPct(1);
      return;
    }
    if (stage.free) {
      // Single hand: one pass through every hand emoji completes the mode.
      g.deckPos += 1;
      if (g.deckPos >= g.deck.length) { winRun(); return; }
      g.limit = Math.max(2.5, stage.limit - g.deckPos * 0.08);
      g.target = [g.deck[g.deckPos]];
      g.deadline = now + g.limit * 1000;
      g.holdStart = null;
      setTarget(g.target); setPct(1);
      return;
    }
    if (g.round >= ROUNDS) {
      g.playing = false;
      g.playMs += now - g.segStart;
      setReaction(FACES[rnd(FACES.length)]);
      setScreen("cleared");
      return;
    }
    g.target = pickTarget(stage, [...g.target].sort().join());
    g.deadline = now + g.limit * 1000;
    g.holdStart = null;
    setTarget(g.target); setPct(1);
  }

  function newRun(mode) {
    g.mode = mode;
    g.stages = STAGE_SETS[mode];
    g.score = 0; g.revived = false; g.best = 0; g.ending = false; g.playMs = 0;
    setNewUnlock("");
    setCanRevive(true); setCopied(false);
    showIntro(0);
  }
  function retryStage() { g.score = g.stageStartScore; showIntro(g.stageIdx); }
  function revive() {
    g.revived = true; setCanRevive(false);
    showIntro(g.stageIdx); // keeps the score earned so far
  }

  async function endRun() {
    if (g.ending) return;
    g.ending = true;
    const next = { total: progress.total + g.score, best: Math.max(progress.best, g.best || 0) };
    setProgress(next); store.set("gr-progress", next);
    if (g.score > 0) {
      try { await postScore(name.trim() || "Player", g.score, g.best || 1); } catch { /* backend offline */ }
    }
    g.score = 0;
    setBoard(await getScores());
    setScreen("home");
  }

  function submitRoll() {
    const roll = name.trim();
    if (roll) setProfile({ ...STUDENT, roll });
  }

  function startGame() {
    const live = videoRef.current?.srcObject?.getVideoTracks().some((t) => t.readyState === "live");
    if (camStatus === "ready" && live) setScreen("modes"); else setScreen("permission");
  }
  async function openBoard() { setBoard(await getScores()); setScreen("board"); }
  async function share() {
    const text = g.stages[0].free ? `I scored ${g.score} points in Gesture Rush!` : `I reached Stage ${(g.best || 1)} with ${g.score} points in Gesture Rush!`;
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { /* ignore */ }
  }
  useEffect(() => { getScores().then(setBoard); }, []);

  /* ---------- ui ---------- */
  const stage = g.stages[stageIdx];
  const belt = beltFor(progress.total);
  const nb = nextBelt(progress.total);
  const camVisible = ["intro", "play", "cleared", "over"].includes(screen);

  const unlockedIn = (m) => unlocked.includes(m);
  const pv = PREVIEW[previewMode];
  const pvLocked = !unlockedIn(previewMode);
  const nextAt = nb ? nb[1] : null;
  const beltPct = nb ? Math.min(100, ((progress.total - belt[1]) / (nb[1] - belt[1])) * 100) : 100;

  const Top = () => (
    <header className="topbar">
      <div className="brand">
        <div className="logo"><span className="material-symbols-outlined" aria-hidden="true">front_hand</span></div>
        <span>Gesture Rush</span>
      </div>
      <div className="pill"><span className="material-symbols-outlined" aria-hidden="true">videocam</span>Browser-only camera</div>
    </header>
  );
  const Foot = () => (
    <footer className="foot"><span>Gesture Rush · Solo Pose Challenge</span><span>On-device vision · No video stored</span></footer>
  );
  const Icon = ({ n }) => <span className="material-symbols-outlined" aria-hidden="true">{n}</span>;

  return (
    <>
      <div className={`cam ${camVisible ? "on" : ""}`}>
        <video ref={videoRef} playsInline muted />
        <canvas ref={canvasRef} />
        {screen !== "play" && camVisible && <div className="dim" />}
      </div>

      {screen === "home" && (
        <div className="shell">
          <Top />
          <main className="stage-wrap">
            <div className="col" style={{ width: "100%" }}>
            <div className="hero">
              <h1>Gesture Rush</h1>
              <p className="lead">Copy the pose before the bar runs out.</p>
            </div>
            <div className="home-grid">
              <section className="col">
                <article className="card-el">
                  <header className="card-head">
                    <span className="label">Solo mode progression</span>
                    <div className="tabs" role="tablist" aria-label="Game modes">
                      {MODE_ORDER.map((m, i) => (
                        <button key={m} type="button" role="tab" className="tab" aria-selected={previewMode === m} onClick={() => setPreviewMode(m)}>
                          {!unlockedIn(m) && <Icon n="lock" />}{i + 1}. {MODE_NAMES[m]}
                        </button>
                      ))}
                    </div>
                  </header>
                  <div className="preview">
                    <div className="preview-main">
                      <div className="icon-tile"><Icon n={pv.icon} /></div>
                      <div className="preview-text">
                        <span className={`badge ${pvLocked ? "locked" : ""}`}>{pvLocked ? pv.locked : `Unlocked · Stage ${MODE_ORDER.indexOf(previewMode) + 1}`}</span>
                        <h2 style={{ fontSize: 20 }}>{pv.title}</h2>
                        <p className="muted">{pv.desc}</p>
                      </div>
                    </div>
                    <div className="meter">
                      <div className="meter-row"><span>{belt[0]} belt</span><span className="mono">{progress.total}{nextAt ? ` / ${nextAt}` : ""}</span></div>
                      <div className="track"><i style={{ width: `${beltPct}%` }} /></div>
                    </div>
                  </div>
                </article>

                <ol className="steps">
                  <li className="card-out"><span className="step-num">1</span><h3>Allow the camera.</h3><p className="muted">Video stays in your browser and is never uploaded.</p></li>
                  <li className="card-out"><span className="step-num">2</span><h3>Unlock modes in order.</h3><p className="muted">Start with single hand, then two hands, then faces. All solo.</p></li>
                  <li className="card-out"><span className="step-num">3</span><h3>Copy the prompt.</h3><p className="muted">Hold the pose for a moment to lock it in.</p></li>
                </ol>
              </section>

              <aside>
                <article className="card-el" style={{ padding: 28 }}>
                  <header className="card-head" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
                    <div className="stack" style={{ gap: 4 }}>
                      <h2>Player check-in</h2>
                      <p className="muted">Enter your roll number to load your profile.</p>
                    </div>
                    {profile && <span className="verified"><Icon n="verified" />Verified</span>}
                  </header>

                  <form className="field" onSubmit={(e) => { e.preventDefault(); submitRoll(); }}>
                    <label className="label" htmlFor="roll">Roll number</label>
                    <div className="field-row">
                      <input
                        id="roll"
                        className="input"
                        value={name}
                        maxLength={16}
                        inputMode="numeric"
                        placeholder="Enter roll number (e.g. 1234)"
                        onChange={(e) => { setName(e.target.value); setProfile(null); }}
                      />
                      <button type="submit" className="icon-btn" aria-label="Look up roll number" disabled={!name.trim()}><Icon n="arrow_forward" /></button>
                    </div>
                  </form>

                  {profile && (
                    <dl className="profile">
                      <div><dt>Name</dt><dd>{profile.name}</dd></div>
                      <hr />
                      <div><dt>Roll number</dt><dd className="mono">{profile.roll}</dd></div>
                      <hr />
                      <div><dt>Department</dt><dd>{profile.department}</dd></div>
                    </dl>
                  )}

                  <footer className="stack">
                    {profile && <button className="btn btn-primary btn-block btn-lg" onClick={startGame}><Icon n="play_arrow" />Start game</button>}
                    <button className="btn btn-secondary btn-block" onClick={openBoard}><Icon n="leaderboard" />Leaderboard</button>
                  </footer>
                </article>
              </aside>
            </div>
            </div>
          </main>
          <Foot />
        </div>
      )}

      {screen === "permission" && (
        <div className="shell">
          <Top />
          <main className="center-page">
            <div className="card-el" style={{ alignItems: "flex-start" }}>
              <div className="icon-tile"><Icon n="videocam" /></div>
              <h2>Camera access needed</h2>
              <p className="lead">This game tracks your hands and face with your webcam. The video stays on your device and is never uploaded.</p>
              {error && <p className="err">{error}</p>}
              <div className="stack" style={{ width: "100%" }}>
                <button className="btn btn-primary btn-block btn-lg" disabled={camStatus === "loading"} onClick={startCamera}>
                  {camStatus === "loading" ? "Loading hand tracking…" : "Allow camera"}
                </button>
                <button className="btn btn-ghost btn-block" onClick={() => setScreen("home")}>Cancel</button>
              </div>
            </div>
          </main>
          <Foot />
        </div>
      )}

      {screen === "modes" && (
        <div className="shell">
          <Top />
          <main className="center-page wide">
            <div className="hero">
              <h2>Game modes</h2>
              <p className="muted">Finish a mode to unlock the next one.</p>
            </div>
            <div className="modes">
              <button className="mode" disabled={modeBusy} onClick={() => pickMode("hand")}>
                <div className="icon-tile"><Icon n="back_hand" /></div><b>Single hand</b>
                <small>Copy every hand emoji with one hand, one after another.</small>
              </button>
              <button className={`mode ${unlockedIn("hands2") ? "" : "locked"}`} disabled={modeBusy || !unlockedIn("hands2")} onClick={() => pickMode("hands2")}>
                <div className="icon-tile"><Icon n={unlockedIn("hands2") ? "sign_language" : "lock"} /></div><b>Two hands</b>
                <small>{unlockedIn("hands2") ? "Copy two hand emojis at once, a different pose on each hand." : "Finish Single hand to unlock."}</small>
              </button>
              <button className={`mode ${modeBusy ? "loading" : ""} ${unlockedIn("faces") ? "" : "locked"}`} disabled={modeBusy || !unlockedIn("faces")} onClick={() => pickMode("faces")}>
                <div className="icon-tile"><Icon n={unlockedIn("faces") ? "sentiment_satisfied" : "lock"} /></div><b>Faces</b>
                <small>{!unlockedIn("faces") ? "Finish Two hands to unlock." : modeBusy ? "Loading face tracking…" : "Smile, surprise, head tilt, brows, wide open. Copy the expression."}</small>
              </button>
            </div>
            {error && <p className="err">{error}</p>}
            <div><button className="btn btn-ghost" onClick={() => setScreen("home")}><Icon n="arrow_back" />Back to menu</button></div>
          </main>
          <Foot />
        </div>
      )}

      {screen === "board" && (
        <div className="shell">
          <Top />
          <main className="center-page">
            <div className="hero"><h2>Leaderboard</h2><p className="muted">Top runs on this device's server.</p></div>
            {board.length === 0 ? <p className="lead">No scores yet. Finish a run to post one.</p> : (
              <ol className="lb">
                {board.map((s, i) => (
                  <li key={i}><span className="rank">{i + 1}</span><span>{s.name}</span><em>Stage {s.stage ?? 1}</em><b>{s.score}</b></li>
                ))}
              </ol>
            )}
            <div><button className="btn btn-ghost" onClick={() => setScreen("home")}><Icon n="arrow_back" />Back to menu</button></div>
          </main>
          <Foot />
        </div>
      )}

      {screen === "intro" && (
        <main className="overlay-page">
          <div className="panel">
            <p className="kicker">{stage.free ? "Get ready" : stageIdx === 0 ? "Warm up" : `Stage ${stageIdx + 1}`}</p>
            <h2 className="huge">{stage.name}</h2>
            <p className="muted">{stage.note}</p>
          </div>
        </main>
      )}

      {screen === "cleared" && (
        <main className="overlay-page">
          <div className="panel">
            <div className="react" key={reaction}>{reaction}</div>
            <h2 className="huge">Stage {stageIdx + 1} cleared</h2>
            <p className="muted">{stageIdx === g.stages.length - 1 ? "That was the last stage." : `Next: ${g.stages[stageIdx + 1].name}`}</p>
          </div>
        </main>
      )}

      {screen === "play" && (
        <div className="hud">
          <div className="hl">
            <p className="stg">{stage.free ? stage.name : `Stage ${stageIdx + 1}: ${stage.name}`}</p>
            <p className="pts">{score}</p>
          </div>
          <div className="card" key={target.join() + round}>
            <div className="em">{target.map((id) => <span key={id}>{emojiOf(id).emoji}</span>)}</div>
            <b>{target.map((id) => emojiOf(id).label).join(" + ")}</b>
            {stage.free
              ? <small>{stage.double ? "Show both hands, a different pose on each. Thumb doesn't count." : "Copy the hand pose. Thumb doesn't count."}</small>
              : <small>Round {round + 1} / {ROUNDS}{stage.double ? ", show both hands" : ""}</small>}
            <div className="bar"><i style={{ width: `${pct * 100}%` }} /></div>
          </div>
          {g.mode === "faces" && (
            <p className="det">
              {detected ? `Detected: ${emojiOf(detected).emoji} ${emojiOf(detected).label}` : "No expression detected"}
              {metrics && <small>smile {metrics.smile.toFixed(2)} · mouth {metrics.jaw.toFixed(2)} · brows {metrics.brow.toFixed(2)} · tilt {Math.round(metrics.tilt)}°</small>}
            </p>
          )}
          <p className="hr">{belt[0]} Belt</p>
        </div>
      )}

      {screen === "over" && (
        <main className="overlay-page">
          <div className="panel">
            <p className="kicker">{won ? "Nice work" : "Time's up"}</p>
            <h2 className="huge">{won ? (stage.free ? `${MODE_NAMES[g.mode]} complete!` : `All ${g.stages.length} stages cleared`) : "Game over"}</h2>
            {won && newUnlock && <p className="muted">Unlocked: {MODE_NAMES[newUnlock]}</p>}
            <p className="score-line">{stage.free ? `Score ${score}` : `Stage ${stageIdx + 1}, score ${score}`}</p>
            <p className="score-line">Time {fmtTime(g.playMs)}</p>
            <button className="btn btn-primary btn-lg" onClick={endRun}>Exit</button>
          </div>
        </main>
      )}
    </>
  );
}
