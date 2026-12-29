// Loaded before index.js in the test server process.
const net = require("net");
const { createHash } = require("crypto");
const { auth } = require("@iden3/js-iden3-auth");

// Listen on a free loopback port instead of the fixed one, and report it.
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (_port, callback) {
  process.on("message", () =>
    this.getConnections((_error, connections) => process.send({ connections }))
  );
  return listen.call(this, 0, "127.0.0.1", () => {
    callback?.();
    process.send({ port: this.address().port });
  });
};

// Real proofs need a wallet and a live network. Accept tokens starting with
// "valid" and return their hash, so tests can check the body arrived intact.
auth.Verifier.prototype.fullVerify = async (token) => {
  if (!token.startsWith("valid")) throw new Error("invalid token");
  return { from: createHash("sha256").update(token).digest("hex") };
};
