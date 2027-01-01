import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function encryptionKey(env) {
  const value = String(env.WORKSPACE_SECRETS_KEY || "").trim();
  if (!/^[\da-f]{64}$/i.test(value)) {
    throw new Error("WORKSPACE_SECRETS_KEY must be a 64-character hexadecimal key.");
  }
  return Buffer.from(value, "hex");
}

export function encryptWorkspaceSecret(value, env = process.env) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(env), iv);
  const ciphertext = Buffer.concat([
    cipher.update(String(value), "utf8"),
    cipher.final(),
  ]);
  return [
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    ciphertext.toString("base64"),
  ].join(".");
}

export function decryptWorkspaceSecret(value, env = process.env) {
  const [encodedIv, encodedTag, encodedCiphertext, extra] = String(value || "").split(".");
  if (!encodedIv || !encodedTag || !encodedCiphertext || extra !== undefined) {
    throw new Error("The stored workspace secret has an invalid format.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(env),
    Buffer.from(encodedIv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(encodedTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(encodedCiphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
