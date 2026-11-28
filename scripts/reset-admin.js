import "dotenv/config";
import bcrypt from "bcryptjs";
import { closeDatabase, findOne, insertOne, updateOne } from "../db.js";

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;

if (!email || !password || password.length < 14) {
  throw new Error("Set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 14 characters.");
}

try {
  const passwordHash = await bcrypt.hash(password, 12);
  const admin = await findOne("admins", { email });
  if (admin) {
    await updateOne("admins", { id: admin.id }, { $set: { password_hash: passwordHash } });
  } else {
    await insertOne("admins", { email, password_hash: passwordHash });
  }
  console.info(`Administrator credentials updated for ${email}.`);
} finally {
  await closeDatabase();
}
