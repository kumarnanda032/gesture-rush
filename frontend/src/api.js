const API = import.meta.env.VITE_API_URL || "http://localhost:4000";

export async function getScores() {
  try {
    const r = await fetch(`${API}/api/scores`);
    return r.ok ? await r.json() : [];
  } catch { return []; }
}

export async function postScore(name, score, stage) {
  const r = await fetch(`${API}/api/scores`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, score, stage }),
  });
  if (!r.ok) throw new Error("Could not save score.");
}
