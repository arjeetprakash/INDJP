import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const envPath = path.resolve(".env");

if (!fs.existsSync(envPath)) {
  const adminEmail = "admin@localhost";
  const adminPassword = crypto.randomBytes(18).toString("base64url");
  const values = [
    "NODE_ENV=development",
    "PORT=3000",
    `SESSION_SECRET=${crypto.randomBytes(48).toString("base64url")}`,
    `ADMIN_EMAIL=${adminEmail}`,
    `ADMIN_PASSWORD=${adminPassword}`,
    "LOCAL_DATABASE_DIR=./.local-data",
  ];

  fs.writeFileSync(envPath, `${values.join("\n")}\n`, { flag: "wx", mode: 0o600 });
  console.info("Created a local .env file and private local admin account.");
  console.info(`Admin email: ${adminEmail}`);
  console.info(`Admin password: ${adminPassword}`);
  console.info("Keep this password private. It is saved in the ignored .env file.");
} else {
  console.info("Using the existing .env file. Local setup will not overwrite it.");
}
