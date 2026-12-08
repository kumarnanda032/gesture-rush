import { FaceLandmarker, FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";

export const GESTURES = [
  { id: "palm", label: "Open Palm", emoji: "🖐️" },
  { id: "fist", label: "Fist", emoji: "✊" },
  { id: "peace", label: "Peace Sign", emoji: "✌️" },
  { id: "rock", label: "Rock On", emoji: "🤘" },
  { id: "point", label: "Point Up", emoji: "☝️" },
];

export async function createLandmarker() {
  const fileset = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );
  const make = (delegate) => HandLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath:
        "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
      delegate,
    },
    runningMode: "VIDEO",
    numHands: 2,
  });
  try { return await make("GPU"); } catch { return make("CPU"); }
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// A finger is "up" when its tip is farther from the wrist than its middle joint.
export function classify(lm) {
  const wrist = lm[0];
  const up = (tip, pip) => dist(lm[tip], wrist) > dist(lm[pip], wrist) * 1.05;
  const [index, middle, ring, pinky] = [up(8, 6), up(12, 10), up(16, 14), up(20, 18)];
  const count = [index, middle, ring, pinky].filter(Boolean).length;
  if (count === 4) return "palm";
  if (count === 0) return "fist";
  if (index && middle && !ring && !pinky) return "peace";
  if (index && pinky && !middle && !ring) return "rock";
  if (index && !middle && !ring && !pinky) return "point";
  return null;
}

export const FACE_GESTURES = [
  { id: "smile", label: "Big Smile", emoji: "😁" },
  { id: "surprise", label: "Surprise", emoji: "😲" },
  { id: "tilt", label: "Head Tilt", emoji: "🤔" },
  { id: "brows", label: "Eyebrows Up", emoji: "🤨" },
  { id: "wide", label: "Mouth Wide Open", emoji: "😮" },
];

export async function createFaceLandmarker() {
  const fileset = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );
  const make = (delegate) => FaceLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath:
        "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
      delegate,
    },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: true,
  });
  try { return await make("GPU"); } catch { return make("CPU"); }
}

// Live readings from the face model (all 0..1 except tilt, which is degrees).
export function faceMetrics(cats, lm, w, h) {
  const b = Object.fromEntries(cats.map((c) => [c.categoryName, c.score]));
  const avg = (x, y) => ((b[x] || 0) + (b[y] || 0)) / 2;
  const smile = avg("mouthSmileLeft", "mouthSmileRight");
  const jaw = b.jawOpen || 0;
  const brow = Math.max(b.browInnerUp || 0, avg("browOuterUpLeft", "browOuterUpRight"));
  const eyeWide = avg("eyeWideLeft", "eyeWideRight");
  // Eye-line angle, folded so a level head is 0 and a tilt either way is positive.
  let tilt = Math.abs((Math.atan2((lm[263].y - lm[33].y) * h, (lm[263].x - lm[33].x) * w) * 180) / Math.PI);
  if (tilt > 90) tilt = 180 - tilt;
  return { smile, jaw, brow, eyeWide, tilt };
}

// Thresholds are deliberately forgiving; raise them if poses trigger by accident.
export function classifyFace(cats, lm, w, h) {
  const m = faceMetrics(cats, lm, w, h);
  if (m.smile > 0.35) return "smile";
  if (m.jaw > 0.12 && (m.brow > 0.2 || m.eyeWide > 0.2)) return "surprise";
  if (m.jaw > 0.3) return "wide";
  if (m.brow > 0.3 && m.jaw < 0.12) return "brows";
  if (m.tilt > 10) return "tilt";
  return null;
}
