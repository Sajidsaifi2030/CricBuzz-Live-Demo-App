require("dotenv").config();

const express = require("express");
const http = require("http");
const cors = require("cors");
const helmet = require("helmet");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const { Server } = require("socket.io");
const fs = require("fs");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const PORT = process.env.PORT || 3001;
const SECRET = process.env.JWT_SECRET;

if (!SECRET || SECRET.includes("change-this")) {
  console.error("Please set a secure JWT_SECRET in .env");
  process.exit(1);
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.use("/api/", rateLimit({
  windowMs: 60 * 1000,
  limit: 120
}));

const dataDir = path.join(__dirname, "data");
const dataFile = path.join(dataDir, "db.json");

if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir);

let db = fs.existsSync(dataFile)
  ? JSON.parse(fs.readFileSync(dataFile, "utf8"))
  : { users: [], matches: [], balls: [], predictions: [], chats: [] };

function save() {
  fs.writeFileSync(dataFile, JSON.stringify(db, null, 2));
}

function id() {
  return require("crypto").randomUUID();
}

function tokenFor(user) {
  return jwt.sign(
    { id: user.id, role: user.role },
    SECRET,
    { expiresIn: "7d" }
  );
}

function auth(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : null;

    if (!token) return res.status(401).json({ error: "Login required" });

    req.user = jwt.verify(token, SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

function admin(req, res, next) {
  if (req.user.role !== "admin") {
    return res.status(403).json({ error: "Admin access required" });
  }
  next();
}

// Initial admin account
async function initialize() {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  if (!db.users.some(u => u.email === email)) {
    db.users.push({
      id: id(),
      name: "Administrator",
      email,
      password: await bcrypt.hash(password, 12),
      role: "admin"
    });
    save();
  }
}

// Demo match: clearly labelled as simulated data
function createDemo() {
  if (db.matches.some(m => m.id === "demo")) return;

  db.matches.push({
    id: "demo",
    team1: "India",
    team2: "Australia",
    status: "LIVE",
    isDemo: true,
    innings: 1,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    players: [
      { name: "Demo Batter 1", runs: 0, balls: 0, out: false },
      { name: "Demo Batter 2", runs: 0, balls: 0, out: false }
    ],
    bowler: { name: "Demo Bowler", overs: 0, runs: 0, wickets: 0 },
    seq: 0
  });
  save();
}

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

// Signup
app.post("/api/auth/signup", async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password || password.length < 8) {
      return res.status(400).json({
        error: "Name, email and password (minimum 8 characters) required"
      });
    }

    const cleanEmail = email.trim().toLowerCase();

    if (db.users.some(u => u.email === cleanEmail)) {
      return res.status(409).json({ error: "Email already registered" });
    }

    const user = {
      id: id(),
      name: name.trim(),
      email: cleanEmail,
      password: await bcrypt.hash(password, 12),
      role: "fan"
    };

    db.users.push(user);
    save();

    res.status(201).json({
      token: tokenFor(user),
      user: { id: user.id, name: user.name, email: user.email, role: user.role }
    });
  } catch {
    res.status(500).json({ error: "Signup failed" });
  }
});

// Login
app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;

  const user = db.users.find(
    u => u.email === String(email || "").trim().toLowerCase()
  );

  if (!user || !await bcrypt.compare(password || "", user.password)) {
    return res.status(401).json({ error: "Incorrect email or password" });
  }

  res.json({
    token: tokenFor(user),
    user: { id: user.id, name: user.name, email: user.email, role: user.role }
  });
});

// Current user
app.get("/api/auth/me", auth, (req, res) => {
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: "User not found" });

  res.json({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role
  });
});

// All matches
app.get("/api/matches", (req, res) => {
  res.json(db.matches.map(m => ({
    ...m,
    source: m.isDemo ? "SIMULATED DEMO" : "EXTERNAL DATA"
  })));
});

// Single match
app.get("/api/matches/:id", (req, res) => {
  const match = db.matches.find(m => m.id === req.params.id);
  if (!match) return res.status(404).json({ error: "Match not found" });
  res.json(match);
});

// Ball feed after a sequence number
app.get("/api/matches/:id/balls", (req, res) => {
  const since = Math.max(0, Number(req.query.since) || 0);

  const balls = db.balls
    .filter(b => b.matchId === req.params.id && b.seq > since)
    .sort((a, b) => a.seq - b.seq);

  res.json({ balls });
});

// Live WebSocket connection
io.on("connection", socket => {
  socket.on("join-match", ({ matchId, since = 0 } = {}) => {
    if (!db.matches.some(m => m.id === matchId)) return;

    socket.join(matchId);

    const missed = db.balls
      .filter(b => b.matchId === matchId && b.seq > Number(since))
      .sort((a, b) => a.seq - b.seq);

    socket.emit("replay", missed);
  });
});

// Predictions
app.post("/api/matches/:id/predictions", auth, (req, res) => {
  const matchId = req.params.id;
  const match = db.matches.find(m => m.id === matchId);
  const { innings, over, bucket } = req.body;

  if (!match) return res.status(404).json({ error: "Match not found" });

  if (![0, 1, 2].includes(Number(bucket))) {
    return res.status(400).json({ error: "Bucket must be 0, 1 or 2" });
  }

  if (Number(innings) !== match.innings ||
      !Number.isInteger(Number(over)) ||
      Number(over) < 0) {
    return res.status(400).json({ error: "Invalid innings or over" });
  }

  const key = Number(over);
  const existing = db.predictions.find(p =>
    p.userId === req.user.id &&
    p.matchId === matchId &&
    p.innings === Number(innings) &&
    p.over === key
  );

  if (existing) {
    return res.status(409).json({ error: "Prediction already submitted" });
  }

  const actualOver = Math.floor(match.legalBalls / 6);

  if (actualOver !== key) {
    return res.status(409).json({ error: "Prediction window is closed" });
  }

  const prediction = {
    id: id(),
    matchId,
    userId: req.user.id,
    innings: Number(innings),
    over: key,
    bucket: Number(bucket),
    points: 0
  };

  db.predictions.push(prediction);
  save();

  res.status(201).json({ message: "Prediction submitted", prediction });
});

// Leaderboard
app.get("/api/matches/:id/leaderboard", (req, res) => {
  const totals = {};

  db.predictions
    .filter(p => p.matchId === req.params.id)
    .forEach(p => {
      totals[p.userId] = (totals[p.userId] || 0) + p.points;
    });

  const leaderboard = Object.entries(totals)
    .map(([userId, points]) => ({
      name: db.users.find(u => u.id === userId)?.name || "Fan",
      points
    }))
    .sort((a, b) => b.points - a.points);

  res.json({ leaderboard });
});

// Fan chat
app.post("/api/matches/:id/chat", auth, (req, res) => {
  const match = db.matches.find(m => m.id === req.params.id);
  const text = String(req.body.text || "").trim();

  if (!match) return res.status(404).json({ error: "Match not found" });
  if (!text || text.length > 300) {
    return res.status(400).json({ error: "Message must be 1-300 characters" });
  }

  const recent = db.chats.filter(c =>
    c.userId === req.user.id && Date.now() - c.time < 10000
  );

  if (recent.length >= 5) {
    return res.status(429).json({ error: "Chat rate limit reached" });
  }

  const message = {
    id: id(),
    matchId: match.id,
    userId: req.user.id,
    name: db.users.find(u => u.id === req.user.id)?.name || "Fan",
    text,
    time: Date.now()
  };

  db.chats.push(message);
  save();

  io.to(match.id).emit("chat-message", message);
  res.status(201).json(message);
});

// Grounded match question answering
app.post("/api/matches/:id/ask", (req, res) => {
  const match = db.matches.find(m => m.id === req.params.id);
  if (!match) return res.status(404).json({ error: "Match not found" });

  const question = String(req.body.question || "").toLowerCase();

  if (question.includes("score") || question.includes("run")) {
    return res.json({
      answer: `${match.team1}: ${match.runs}/${match.wickets} in ${Math.floor(match.legalBalls / 6)}.${match.legalBalls % 6} overs.`
    });
  }

  if (question.includes("player") || question.includes("batter")) {
    return res.json({
      answer: match.players.map(p =>
        `${p.name}: ${p.runs} runs (${p.balls} balls)`
      ).join("; ")
    });
  }

  return res.json({
    answer: "I can answer questions about the score and batter data currently stored for this match. Other information is not available."
  });
});

// Admin-only simulator endpoint
app.post("/api/matches/:id/simulate", auth, admin, (req, res) => {
  const match = db.matches.find(m => m.id === req.params.id);

  if (!match) return res.status(404).json({ error: "Match not found" });

  const runs = Number(req.body.runs);
  const validRuns = [0, 1, 2, 3, 4, 6];

  if (!validRuns.includes(runs)) {
    return res.status(400).json({ error: "Invalid runs" });
  }

  const ball = {
    id: id(),
    matchId: match.id,
    seq: ++match.seq,
    innings: match.innings,
    over: Math.floor(match.legalBalls / 6),
    ball: match.legalBalls % 6 + 1,
    runs,
    wicket: Boolean(req.body.wicket),
    time: Date.now()
  };

  match.runs += runs;
  match.legalBalls++;

  if (ball.wicket) match.wickets++;

  const batter = match.players[0];
  batter.runs += runs;
  batter.balls++;

  if (ball.wicket) batter.out = true;

  db.balls.push(ball);
  save();

  io.to(match.id).emit("ball", ball);
  io.to(match.id).emit("score-update", match);

  res.json({ ball, match });
});

// Demo ball simulator
function startDemo() {
  const interval = Number(process.env.DEMO_INTERVAL_MS) || 3000;

  setInterval(() => {
    const match = db.matches.find(m => m.id === "demo");
    if (!match || match.status !== "LIVE") return;

    const outcomes = [0, 1, 1, 2, 4, 6, 0, 1];
    const runs = outcomes[Math.floor(Math.random() * outcomes.length)];

    const ball = {
      id: id(),
      matchId: match.id,
      seq: ++match.seq,
      innings: match.innings,
      over: Math.floor(match.legalBalls / 6),
      ball: match.legalBalls % 6 + 1,
      runs,
      wicket: false,
      time: Date.now()
    };

    match.runs += runs;
    match.legalBalls++;
    match.players[0].runs += runs;
    match.players[0].balls++;

    db.balls.push(ball);
    save();

    io.to("demo").emit("ball", ball);
    io.to("demo").emit("score-update", match);
  }, interval);
}

initialize().then(() => {
  createDemo();

  server.listen(PORT, () => {
    console.log(`CricHeros Live running on port ${PORT}`);
    startDemo();
  });
});