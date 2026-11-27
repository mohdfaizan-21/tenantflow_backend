import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (err, key) => {
        if (err) reject(err);
        else resolve(key);
      },
    );
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return [
    "scrypt-v1",
    salt,
    (await derive(password, salt)).toString("hex"),
  ].join("$");
}

export async function verifyPassword(password: string, stored: string) {
  const [version, salt, hex] = stored.split("$");
  if (version !== "scrypt-v1" || !salt || !hex) return false;
  const expected = Buffer.from(hex, "hex");
  const candidate = await derive(password, salt);
  return (
    expected.length === candidate.length && timingSafeEqual(candidate, expected)
  );
}
