const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { ethers } = require("ethers");

process.env.JWT_SECRET = "test-jwt-secret-for-vryfd";
process.env.NODE_ENV = "test";
process.env.ADMIN_WALLETS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

const authRoutes = require("../src/routes/auth");
const relayerRoutes = require("../src/routes/relayer");
const attendanceRoutes = require("../src/routes/attendance");
const metadataRoutes = require("../src/routes/metadata");
const { createInvite, createUser, signJWT } = require("../src/services/authService");

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function jsonFetch(server, path, options = {}) {
  const { port } = server.address();
  const res = await fetch(`http://127.0.0.1:${port}${path}`, options);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

describe("auth and access control", () => {
  let server;

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/auth", authRoutes);
    app.use("/api/relay", relayerRoutes);
    app.use("/api/attendance", attendanceRoutes);
    app.use("/api/metadata", metadataRoutes);
    server = await listen(app);
  });

  after(() => {
    server.close();
  });

  it("rejects wallet login without a signature", async () => {
    const { status, body } = await jsonFetch(server, "/api/auth/wallet-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        walletAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      }),
    });
    assert.equal(status, 401);
    assert.match(body.error, /signature|timestamp/i);
  });

  it("issues an admin token only after a matching wallet signature", async () => {
    const wallet = new ethers.Wallet("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
    const issuedAt = Date.now();
    const message =
      `VRYFD wallet login\n\n` +
      `Wallet: ${wallet.address.toLowerCase()}\n` +
      `Issued At: ${issuedAt}`;
    const signature = await wallet.signMessage(message);
    const { status, body } = await jsonFetch(server, "/api/auth/wallet-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        walletAddress: wallet.address,
        signature,
        issuedAt,
        name: "Admin",
      }),
    });
    assert.equal(status, 200);
    assert.equal(body.user.role, "admin");
    assert.ok(body.token);
  });

  it("rejects invite registration for a different email", async () => {
    const invite = createInvite("organizer@vryfd.test", "organizer");
    const { status, body } = await jsonFetch(server, "/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "attacker@vryfd.test",
        password: "password1",
        inviteToken: invite.token,
      }),
    });
    assert.equal(status, 400);
    assert.match(body.error, /different email/i);
  });

  it("omits join codes from the public event list", async () => {
    const { status, body } = await jsonFetch(server, "/api/relay/events");
    assert.equal(status, 200);
    assert.ok(Array.isArray(body.events));
    for (const event of body.events) {
      assert.equal(event.joinCode, undefined);
    }
  });

  it("rejects unauthenticated markAttendance", async () => {
    const { status } = await jsonFetch(server, "/api/relay/markAttendance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventId: 1,
        attendee: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      }),
    });
    assert.equal(status, 401);
  });

  it("rejects attendee tokens on createEvent", async () => {
    const user = createUser("attendee-sec@vryfd.test", "password1", "attendee", "Attendee");
    const token = signJWT({ id: user.id, email: user.email, name: user.name, role: user.role });
    const { status, body } = await jsonFetch(server, "/api/relay/createEvent", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: "Nope",
        startTime: Math.floor(Date.now() / 1000) + 60,
        endTime: Math.floor(Date.now() / 1000) + 3600,
      }),
    });
    assert.equal(status, 403);
    assert.match(body.error, /Organizer or admin/i);
  });

  it("rejects an unauthenticated attendee list", async () => {
    const { status } = await jsonFetch(server, "/api/attendance/event/20/attendees");
    assert.equal(status, 401);
  });

  it("rejects unauthenticated metadata pinning", async () => {
    const { status } = await jsonFetch(server, "/api/metadata/badge/1/pin");
    assert.equal(status, 401);
  });

  it("omits join codes from deployed event records", async () => {
    const { status, body } = await jsonFetch(server, "/api/relay/deployedEvents");
    assert.equal(status, 200);
    for (const info of Object.values(body)) {
      assert.equal(info.joinCode, undefined);
    }
  });
});
