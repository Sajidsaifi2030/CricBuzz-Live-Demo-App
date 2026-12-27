const socket = io();

let token = localStorage.getItem("token");
let selectedMatch = null;
let authMode = "login";
let currentSeq = 0;

function headers() {
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { ...headers(), ...options.headers }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Request failed");
  }

  return data;
}

function showAuth(mode) {
  authMode = mode;
  document.getElementById("authBox").hidden = false;

  const name = document.getElementById("name");
  const button = document.getElementById("authButton");

  name.hidden = mode !== "signup";
  name.required = mode === "signup";
  button.textContent = mode === "signup" ? "Signup" : "Login";
}

document.getElementById("authForm").addEventListener("submit", async e => {
  e.preventDefault();

  try {
    const body = {
      email: document.getElementById("email").value,
      password: document.getElementById("password").value
    };

    if (authMode === "signup") {
      body.name = document.getElementById("name").value;
    }

    const result = await api(`/api/auth/${authMode}`, {
      method: "POST",
      body: JSON.stringify(body)
    });

    token = result.token;
    localStorage.setItem("token", token);

    document.getElementById("authMessage").textContent =
      "Successfully logged in!";

    document.getElementById("userArea").textContent =
      `Welcome, ${result.user.name}`;

    document.getElementById("authBox").hidden = true;
  } catch (error) {
    document.getElementById("authMessage").textContent = error.message;
  }
});

async function loadMatches() {
  try {
    const matches = await api("/api/matches");
    const container = document.getElementById("matches");

    container.innerHTML = "";

    matches.forEach(match => {
      const card = document.createElement("div");
      card.className = "match-card";

      const title = document.createElement("h3");
      title.textContent = `${match.team1} vs ${match.team2}`;

      const status = document.createElement("p");
      status.textContent =
        `${match.status} | ${match.source}`;

      const score = document.createElement("p");
      score.textContent =
        `${match.runs}/${match.wickets}`;

      const button = document.createElement("button");
      button.textContent = "View Match";
      button.onclick = () => selectMatch(match.id);

      card.append(title, status, score, button);
      container.appendChild(card);
    });
  } catch (error) {
    document.getElementById("matches").textContent = error.message;
  }
}

async function selectMatch(matchId) {
  selectedMatch = matchId;
  currentSeq = 0;

  socket.emit("join-match", {
    matchId,
    since: currentSeq
  });

  await loadScore();
  await loadBalls();
  await loadLeaderboard();
}

async function loadScore() {
  if (!selectedMatch) return;

  try {
    const match = await api(`/api/matches/${selectedMatch}`);

    document.getElementById("score").innerHTML = "";

    const box = document.createElement("div");
    box.className = "score-card";

    const heading = document.createElement("h2");
    heading.textContent = `${match.team1} vs ${match.team2}`;

    const score = document.createElement("div");
    score.className = "score";
    score.textContent = `${match.runs}/${match.wickets}`;

    const overs = document.createElement("p");
    overs.textContent =
      `Overs: ${Math.floor(match.legalBalls / 6)}.${match.legalBalls % 6}`;

    const status = document.createElement("p");
    status.textContent = match.isDemo
      ? "SIMULATED DEMO MATCH"
      : match.status;

    box.append(heading, score, overs, status);
    document.getElementById("score").appendChild(box);

    const players = document.getElementById("players");
    players.innerHTML = "<h3>Players</h3>";

    match.players.forEach(player => {
      const div = document.createElement("div");
      div.className = "player";
      div.textContent =
        `${player.name}: ${player.runs} runs (${player.balls} balls)`;
      players.appendChild(div);
    });
  } catch (error) {
    document.getElementById("score").textContent = error.message;
  }
}

async function loadBalls() {
  if (!selectedMatch) return;

  const result = await api(
    `/api/matches/${selectedMatch}/balls?since=0`
  );

  const container = document.getElementById("balls");
  container.innerHTML = "";

  result.balls.slice().reverse().forEach(ball => {
    currentSeq = Math.max(currentSeq, ball.seq);

    const div = document.createElement("div");
    div.className = "ball-item";
    div.textContent =
      `Over ${ball.over}.${ball.ball} — ${ball.runs} runs`;

    container.appendChild(div);
  });
}

socket.on("ball", ball => {
  if (ball.matchId !== selectedMatch) return;

  if (ball.seq > currentSeq) {
    currentSeq = ball.seq;
    loadScore();
    loadBalls();
  }
});

socket.on("score-update", match => {
  if (match.id === selectedMatch) loadScore();
});

socket.on("replay", balls => {
  balls.forEach(ball => {
    if (ball.seq > currentSeq) currentSeq = ball.seq;
  });

  loadScore();
  loadBalls();
});

socket.on("chat-message", message => {
  if (message.matchId !== selectedMatch) return;

  addChatMessage(message);
});

function addChatMessage(message) {
  const div = document.createElement("div");
  div.className = "chat-item";
  div.textContent = `${message.name}: ${message.text}`;

  document.getElementById("chatMessages").prepend(div);
}

async function submitPrediction() {
  if (!token || !selectedMatch) {
    alert("Login and select a match first.");
    return;
  }

  try {
    const match = await api(`/api/matches/${selectedMatch}`);

    const result = await api(
      `/api/matches/${selectedMatch}/predictions`,
      {
        method: "POST",
        body: JSON.stringify({
          innings: match.innings,
          over: Math.floor(match.legalBalls / 6),
          bucket: Number(document.getElementById("prediction").value)
        })
      }
    );

    document.getElementById("predictionMessage").textContent =
      result.message;
  } catch (error) {
    document.getElementById("predictionMessage").textContent =
      error.message;
  }
}

async function loadLeaderboard() {
  if (!selectedMatch) return;

  const result = await api(
    `/api/matches/${selectedMatch}/leaderboard`
  );

  const container = document.getElementById("leaderboard");
  container.innerHTML = "";

  result.leaderboard.forEach((user, index) => {
    const div = document.createElement("div");
    div.className = "player";
    div.textContent = `${index + 1}. ${user.name} — ${user.points} points`;
    container.appendChild(div);
  });
}

async function sendChat() {
  if (!token || !selectedMatch) {
    alert("Login and select a match first.");
    return;
  }

  const input = document.getElementById("chatInput");

  try {
    await api(`/api/matches/${selectedMatch}/chat`, {
      method: "POST",
      body: JSON.stringify({ text: input.value })
    });

    input.value = "";
  } catch (error) {
    alert(error.message);
  }
}

async function askMatch() {
  if (!selectedMatch) {
    alert("Select a match first.");
    return;
  }

  try {
    const result = await api(`/api/matches/${selectedMatch}/ask`, {
      method: "POST",
      body: JSON.stringify({
        question: document.getElementById("question").value
      })
    });

    document.getElementById("answer").textContent = result.answer;
  } catch (error) {
    document.getElementById("answer").textContent = error.message;
  }
}

loadMatches();

setInterval(() => {
  loadMatches();
  loadLeaderboard();
}, 10000);