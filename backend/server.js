import express from "express";
import cors from "cors";
import fs from "fs/promises";

const app = express();
const FILE = new URL("./scores.json", import.meta.url);

// Allow local dev plus the deployed frontend (set FRONTEND_ORIGIN on Render, no trailing slash).
const allowed = [/^http:\/\/localhost:\d+$/, process.env.FRONTEND_ORIGIN].filter(Boolean);
app.use(cors({ origin: allowed }));
app.use(express.json({ limit: "1kb" }));

const read = async () => {
  try { return JSON.parse(await fs.readFile(FILE, "utf8")); } catch { return []; }
};

app.get("/api/health", (_req, res) => res.json({ ok: true }));

app.get("/api/scores", async (_req, res) => {
  const all = await read();
  res.json(all.sort((a, b) => b.score - a.score).slice(0, 10));
});

app.post("/api/scores", async (req, res) => {
  const name = String(req.body?.name ?? "").trim().slice(0, 16);
  const score = Number(req.body?.score);
  const stage = Number(req.body?.stage ?? 1);
  if (!name || !Number.isInteger(score) || score < 1 || score > 1000 || !Number.isInteger(stage) || stage < 1 || stage > 10) {
    return res.status(400).json({ error: "Invalid name, score or stage." });
  }
  const all = await read();
  all.push({ name, score, stage, at: new Date().toISOString() });
  all.sort((a, b) => b.score - a.score);
  await fs.writeFile(FILE, JSON.stringify(all.slice(0, 100), null, 2));
  res.status(201).json({ ok: true });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`API running on port ${PORT}`));