const test = require("node:test");
const assert = require("node:assert/strict");

const BASE = "http://localhost:3001";

test("Health API should return ok", async () => {
  const response = await fetch(`${BASE}/api/health`);
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.status, "ok");
});

test("Matches API should return demo match", async () => {
  const response = await fetch(`${BASE}/api/matches`);
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.ok(data.some(match => match.id === "demo"));
});

test("Invalid login should fail", async () => {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "wrong@example.com",
      password: "wrongpassword"
    })
  });

  assert.equal(response.status, 401);
});