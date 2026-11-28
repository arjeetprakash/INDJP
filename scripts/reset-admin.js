import "dotenv/config";
import bcrypt from "bcryptjs";
import { pool } from "../db.js";

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;

if (!email || !password || password.length < 14) {
  throw new Error("Set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 14 characters.");
}

try {
  const passwordHash = await bcrypt.hash(password, 12);
  await pool.query(
    `INSERT INTO admins (email, password_hash) VALUES ($1, $2)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
    [email, passwordHash],
  );
  console.info(`Administrator credentials updated for ${email}.`);
} finally {
  await pool.end();
}
