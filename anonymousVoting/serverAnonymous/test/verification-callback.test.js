const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const net = require("node:net");
const path = require("node:path");
const { afterEach, beforeEach, test } = require("node:test");
const { setTimeout: sleep } = require("node:timers/promises");

const root = path.join(__dirname, "..");
const LIMIT = 100 * 1024;

let server;
let port;

beforeEach(async () => {
  server = fork("index.js", {
    cwd: root,
    execArgv: ["-r", path.join(__dirname, "support/preload.js")],
    silent: true,
  });
  [{ port }] = await once(server, "message");
});

afterEach(async () => {
  if (server.exitCode !== null) return;
  server.kill();
  await once(server, "exit");
});

const url = (sessionId = "session") =>
  `http://127.0.0.1:${port}/api/verification-callback?sessionId=${sessionId}`;

const post = (body, options) =>
  fetch(url(), { method: "POST", body, ...options });

// Sends part of a request on a raw socket, then drops the connection.
async function interrupt(headers, body, drop = (socket) => socket.destroy()) {
  const socket = net.connect(port, "127.0.0.1");
  socket.on("error", () => {});
  await once(socket, "connect");
  socket.write(
    `POST /api/verification-callback?sessionId=session HTTP/1.1\r\nHost: test\r\n${headers}\r\n\r\n${body}`
  );
  await sleep(50);
  const closed = once(socket, "close");
  drop(socket);
  socket.resume();
  await closed;
}

async function assertServesValidRequests() {
  await sleep(100); // let a crash, if any, happen
  assert.equal(server.exitCode, null, "verifier process exited");

  const token = "valid-token";
  const response = await post(token);
  const hash = createHash("sha256").update(token).digest("hex");
  assert.equal(response.status, 200);
  assert.equal(
    await response.text(),
    `User ${hash} succesfully authenticated`
  );
}

test("accepts a valid token", async () => {
  await assertServesValidRequests();
});

test("accepts a token of exactly the maximum size", async () => {
  assert.equal((await post("valid".padEnd(LIMIT, "x"))).status, 200);
});

const interruptions = {
  "closed mid-body": ["Content-Length: 1000", "valid"],
  "half-closed mid-body": ["Content-Length: 1000", "valid", (s) => s.end()],
  "reset mid-body": ["Content-Length: 1000", "valid", (s) => s.resetAndDestroy()],
  "closed before any body": ["Content-Length: 1000", ""],
  "closed mid-chunked-body": ["Transfer-Encoding: chunked", "5\r\nvalid\r\n"],
};

for (const [name, args] of Object.entries(interruptions)) {
  test(`survives an upload ${name}`, async () => {
    await interrupt(...args);
    await assertServesValidRequests();
  });
}

test("survives many interrupted uploads without leaking connections", async () => {
  await Promise.all(
    Array.from({ length: 50 }, () => interrupt("Content-Length: 1000", "valid"))
  );
  await sleep(100);

  const reply = once(server, "message");
  server.send("connections");
  assert.equal((await reply)[0].connections, 0);
  await assertServesValidRequests();
});

test("survives a malformed chunked body", async () => {
  await interrupt("Transfer-Encoding: chunked", "not-a-size\r\nvalid");
  await assertServesValidRequests();
});

test("rejects an invalid token", async () => {
  assert.equal((await post("junk")).status, 500);
  await assertServesValidRequests();
});

test("rejects a body declared larger than the limit", async () => {
  const response = await post("x".repeat(LIMIT + 1));
  assert.equal(response.status, 413);
  assert.equal(response.headers.get("connection"), "close");
  await assertServesValidRequests();
});

test("rejects a chunked body that grows past the limit", async () => {
  async function* chunks() {
    for (let i = 0; i < 11; i++) yield Buffer.alloc(10 * 1024, "x");
  }
  assert.equal((await post(chunks(), { duplex: "half" })).status, 413);
  await assertServesValidRequests();
});

test("tells the session when its upload is interrupted", async () => {
  // a minimal Socket.IO client over HTTP long polling
  const io = `http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling`;
  const poll = async (sid) => (await fetch(`${io}&sid=${sid}`)).text();
  const { sid } = JSON.parse((await (await fetch(io)).text()).slice(1));
  await fetch(`${io}&sid=${sid}`, { method: "POST", body: "40" });
  await poll(sid);

  await interrupt("Content-Length: 1000", "valid");
  await sleep(100);
  assert.match(
    await poll(sid),
    /42\["session",\{"fn":"handleVerification","status":"ERROR","data":"request aborted"\}\]/
  );
});
