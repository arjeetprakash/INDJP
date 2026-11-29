import bcrypt from "bcryptjs";
import { GridFSBucket, MongoClient, ObjectId } from "mongodb";
import { defaultJoinForm } from "./form-config.js";
import { defaultPageContent } from "./page-content-defaults.js";

const isLocal = !process.env.MONGODB_URI && process.env.NODE_ENV === "development";
const DEFAULT_QUERY_LIMIT = 100;
const MAX_QUERY_LIMIT = 500;

if (!process.env.MONGODB_URI && !isLocal) {
  throw new Error("MONGODB_URI is required unless NODE_ENV=development for local preview.");
}

let localDatabase = null;

if (isLocal) {
  const { PGlite } = await import("@electric-sql/pglite");

  localDatabase = new PGlite(
    process.env.LOCAL_DATABASE_DIR || "./.local-data"
  );
}
let mongoClient;
let mongoDatabase;
let mediaBucket;
const createdAtCollections = new Set([
  "admins",
  "articles",
  "events",
  "submissions",
  "media",
  "homepage_slides",
]);
const updatedAtCollections = new Set([
  "page_content",
  "articles",
  "events",
  "join_form_config",
  "homepage_slides",
]);

export const isLocalDatabase = isLocal;
export const clientPromise = isLocal
  ? null
  : MongoClient.connect(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 10000,
      maxPoolSize: 10,
      minPoolSize: 0,
      maxConnecting: 2,
      maxIdleTimeMS: 30000,
    }).then((client) => {
      mongoClient = client;
      const databaseName = process.env.MONGODB_DB || undefined;
      mongoDatabase = databaseName ? client.db(databaseName) : client.db();
      mediaBucket = new GridFSBucket(mongoDatabase, { bucketName: "media_uploads" });
      return client;
    });

function mongoSort(sort) {
  if (!sort) return sort;
  return Object.fromEntries(
    Object.entries(sort).map(([field, direction]) => [field === "id" ? "_id" : field, direction]),
  );
}

function collection(name) {
  if (!/^[a-z_]+$/.test(name)) throw new Error("Invalid collection name.");
  return mongoDatabase.collection(name);
}

async function ensureMongoReady() {
  if (!isLocal) await clientPromise;
}

function normalizeDocument(document) {
  if (!document) return null;
  const { _id, ...fields } = document;
  return { ...fields, id: String(_id) };
}

function mongoProjection(projection) {
  if (!projection || !projection.id) return projection;
  return { ...projection, _id: 1 };
}

function normalizeFilter(filter = {}) {
  const normalized = { ...filter };
  if (typeof normalized.id === "string") {
    normalized._id = ObjectId.isValid(normalized.id)
      ? new ObjectId(normalized.id)
      : normalized.id;
    delete normalized.id;
  }
  return normalized;
}

function sqlIdentifier(value) {
  if (!/^[a-z_]+$/.test(value)) throw new Error("Invalid database field.");
  return `"${value}"`;
}

function localValue(field, value) {
  if (field === "id" && typeof value === "string" && /^\d+$/.test(value)) {
    return Number(value);
  }
  return value instanceof Date ? value.toISOString() : value;
}

function buildLocalWhere(filter, values) {
  const clauses = [];
  for (const [field, condition] of Object.entries(filter)) {
    if (field === "$or" || field === "$and") {
      const branches = condition.map((part) => `(${buildLocalWhere(part, values) || "TRUE"})`);
      clauses.push(`(${branches.join(field === "$or" ? " OR " : " AND ")})`);
      continue;
    }

    const column = sqlIdentifier(field);
    if (condition && typeof condition === "object" && !(condition instanceof Date) && !Array.isArray(condition)) {
      for (const [operator, operand] of Object.entries(condition)) {
        if (operator === "$exists") {
          clauses.push(operand ? `${column} IS NOT NULL` : `${column} IS NULL`);
        } else if (operator === "$in") {
          if (!operand.length) {
            clauses.push("FALSE");
          } else {
            const placeholders = operand.map((item) => {
              values.push(localValue(field, item));
              return `$${values.length}`;
            });
            clauses.push(`${column} IN (${placeholders.join(", ")})`);
          }
        } else {
          const sqlOperator = { $gte: ">=", $gt: ">", $lte: "<=", $lt: "<", $ne: "<>" }[operator];
          if (!sqlOperator) throw new Error(`Unsupported database operator: ${operator}`);
          values.push(localValue(field, operand));
          clauses.push(`${column} ${sqlOperator} $${values.length}`);
        }
      }
    } else if (condition === null) {
      clauses.push(`${column} IS NULL`);
    } else {
      values.push(localValue(field, condition));
      clauses.push(`${column} = $${values.length}`);
    }
  }
  return clauses.join(" AND ");
}

function buildLocalSort(sort) {
  if (!sort || !Object.keys(sort).length) return "";
  return ` ORDER BY ${Object.entries(sort)
    .map(([field, direction]) => `${sqlIdentifier(field)} ${direction < 0 ? "DESC" : "ASC"}${field === "starts_at" && direction < 0 ? " NULLS FIRST" : ""}`)
    .join(", ")}`;
}

function localProjection(projection) {
  if (!projection || !Object.keys(projection).length) return "*";
  return Object.keys(projection)
    .filter((field) => projection[field])
    .map(sqlIdentifier)
    .join(", ");
}

function encodeLocalValue(field, value) {
  return ["definition", "answers"].includes(field) && value !== null
    ? JSON.stringify(value)
    : localValue(field, value);
}

function localInsertSql(name, document) {
  const fields = Object.keys(document);
  const columns = fields.map(sqlIdentifier).join(", ");
  const values = fields.map((field, index) =>
    ["definition", "answers"].includes(field) ? `$${index + 1}::jsonb` : `$${index + 1}`,
  );
  return `INSERT INTO ${sqlIdentifier(name)} (${columns}) VALUES (${values.join(", ")}) RETURNING *`;
}

export async function find(name, filter = {}, options = {}) {
  const requestedLimit = Number.isSafeInteger(options.limit) && options.limit > 0
    ? options.limit
    : DEFAULT_QUERY_LIMIT;
  const limit = Math.min(requestedLimit, MAX_QUERY_LIMIT);

  if (!isLocal) {
    await ensureMongoReady();
    const cursor = collection(name).find(normalizeFilter(filter));
    if (options.projection) cursor.project(mongoProjection(options.projection));
    if (options.sort) cursor.sort(mongoSort(options.sort));
    cursor.limit(limit);
    return (await cursor.toArray()).map(normalizeDocument);
  }

  const values = [];
  const where = buildLocalWhere(filter, values);
  const sort = buildLocalSort(options.sort);
  const result = await localDatabase.query(
    `SELECT ${localProjection(options.projection)} FROM ${sqlIdentifier(name)}${where ? ` WHERE ${where}` : ""}${sort} LIMIT ${limit}`,
    values,
  );
  return result.rows;
}

export async function findOne(name, filter = {}, options = {}) {
  if (!isLocal) {
    await ensureMongoReady();
    return normalizeDocument(
      await collection(name).findOne(normalizeFilter(filter), {
        projection: mongoProjection(options.projection),
        sort: mongoSort(options.sort),
      }),
    );
  }
  return (await find(name, filter, { ...options, limit: 1 }))[0] || null;
}

export async function insertOne(name, document) {
  const now = new Date();
  const record = {
    ...(createdAtCollections.has(name) ? { created_at: now } : {}),
    ...(updatedAtCollections.has(name) ? { updated_at: now } : {}),
    ...document,
  };
  if (!isLocal) {
    await ensureMongoReady();
    const result = await collection(name).insertOne(record);
    return { ...record, id: String(result.insertedId) };
  }
  const fields = Object.keys(record);
  const values = fields.map((field) => encodeLocalValue(field, record[field]));
  const result = await localDatabase.query(localInsertSql(name, record), values);
  return result.rows[0];
}

export async function updateOne(name, filter, update, { upsert = false } = {}) {
  const fields = update.$set || update;
  if (!isLocal) {
    await ensureMongoReady();
    const result = await collection(name).updateOne(
      normalizeFilter(filter),
      { $set: {
        ...fields,
        ...(updatedAtCollections.has(name) ? { updated_at: new Date() } : {}),
      } },
      { upsert },
    );
    return {
      matchedCount: result.matchedCount,
      modifiedCount: result.modifiedCount,
      upsertedId: result.upsertedId ? String(result.upsertedId) : null,
    };
  }

  const existing = await findOne(name, filter);
  if (!existing) {
    if (!upsert) return { matchedCount: 0, modifiedCount: 0, upsertedId: null };
    const inserted = await insertOne(name, { ...filter, ...fields });
    return { matchedCount: 0, modifiedCount: 0, upsertedId: inserted.id };
  }

  const assignments = [];
  const values = [];
  const updatedFields = {
    ...fields,
    ...(updatedAtCollections.has(name) ? { updated_at: new Date() } : {}),
  };
  for (const [field, value] of Object.entries(updatedFields)) {
    assignments.push(`${sqlIdentifier(field)} = ${["definition", "answers"].includes(field) ? `$${values.length + 1}::jsonb` : `$${values.length + 1}`}`);
    values.push(encodeLocalValue(field, value));
  }
  const where = buildLocalWhere(filter, values);
  const result = await localDatabase.query(
    `UPDATE ${sqlIdentifier(name)} SET ${assignments.join(", ")} WHERE ${where} RETURNING 1`,
    values,
  );
  return { matchedCount: result.rows.length, modifiedCount: result.rows.length, upsertedId: null };
}

export async function deleteOne(name, filter) {
  if (!isLocal) {
    await ensureMongoReady();
    const result = await collection(name).deleteOne(normalizeFilter(filter));
    return { deletedCount: result.deletedCount };
  }
  const values = [];
  const where = buildLocalWhere(filter, values);
  const result = await localDatabase.query(
    `DELETE FROM ${sqlIdentifier(name)} WHERE ${where} RETURNING id`,
    values,
  );
  return { deletedCount: result.rows.length };
}

export async function countDocuments(name, filter = {}) {
  if (!isLocal) {
    await ensureMongoReady();
    return collection(name).countDocuments(normalizeFilter(filter));
  }
  const values = [];
  const where = buildLocalWhere(filter, values);
  const result = await localDatabase.query(
    `SELECT COUNT(*)::int AS count FROM ${sqlIdentifier(name)}${where ? ` WHERE ${where}` : ""}`,
    values,
  );
  return result.rows[0].count;
}

export async function saveImageToDatabase(filename, buffer) {
  if (isLocal) throw new Error("Database image storage is only available in production.");
  await ensureMongoReady();
  const upload = mediaBucket.openUploadStream(filename, {
    contentType: "image/webp",
  });
  await new Promise((resolve, reject) => {
    upload.once("error", reject);
    upload.once("finish", resolve);
    upload.end(buffer);
  });
}

export async function openImageFromDatabase(filename) {
  if (isLocal) return null;
  await ensureMongoReady();
  const file = await mediaBucket.find({ filename }).sort({ uploadDate: -1 }).limit(1).next();
  if (!file) return null;
  return {
    stream: mediaBucket.openDownloadStream(file._id),
    contentType: file.contentType || "image/webp",
    length: file.length,
  };
}

export async function deleteImageFromDatabase(filename) {
  if (isLocal) return;
  await ensureMongoReady();
  const files = await mediaBucket.find({ filename }).limit(10).toArray();
  await Promise.all(files.map((file) => mediaBucket.delete(file._id)));
}

export function isDuplicateKeyError(error) {
  return error?.code === 11000 || error?.code === "23505";
}

export async function closeDatabase() {
  if (isLocal) return localDatabase.close();
  if (mongoClient) return mongoClient.close();
}

async function initializeCollections() {
  if (isLocal) {
    await localDatabase.waitReady;
    await localDatabase.exec(`
      CREATE TABLE IF NOT EXISTS admins (id BIGSERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE TABLE IF NOT EXISTS page_content (locale TEXT PRIMARY KEY, hero_title TEXT NOT NULL, hero_text TEXT NOT NULL, hero_cta TEXT NOT NULL, hero_image TEXT NOT NULL DEFAULT '', history_image TEXT NOT NULL DEFAULT '', about_title TEXT NOT NULL, about_text TEXT NOT NULL, commitments_text TEXT NOT NULL DEFAULT '', ideology_text TEXT NOT NULL DEFAULT '', message_text TEXT NOT NULL DEFAULT '', history_title TEXT NOT NULL, history_text TEXT NOT NULL, join_title TEXT NOT NULL, join_text TEXT NOT NULL, president_title TEXT NOT NULL, president_image TEXT NOT NULL DEFAULT '', president_text TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE TABLE IF NOT EXISTS articles (id BIGSERIAL PRIMARY KEY, locale TEXT NOT NULL, title TEXT NOT NULL, slug TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, image_url TEXT NOT NULL DEFAULT '', published BOOLEAN NOT NULL DEFAULT FALSE, published_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (locale, slug));
      CREATE TABLE IF NOT EXISTS events (id BIGSERIAL PRIMARY KEY, locale TEXT NOT NULL, title TEXT NOT NULL, slug TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, location TEXT NOT NULL DEFAULT '', starts_at TIMESTAMPTZ, image_url TEXT NOT NULL DEFAULT '', published BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (locale, slug));
      CREATE TABLE IF NOT EXISTS submissions (id BIGSERIAL PRIMARY KEY, kind TEXT NOT NULL, locale TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', answers JSONB NOT NULL DEFAULT '[]'::jsonb, consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE TABLE IF NOT EXISTS join_form_config (locale TEXT PRIMARY KEY, definition JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE TABLE IF NOT EXISTS media (id BIGSERIAL PRIMARY KEY, filename TEXT NOT NULL UNIQUE, alt_text TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE TABLE IF NOT EXISTS homepage_slides (id BIGSERIAL PRIMARY KEY, locale TEXT NOT NULL, title TEXT NOT NULL, caption TEXT NOT NULL DEFAULT '', image_url TEXT NOT NULL, image_fit TEXT NOT NULL DEFAULT 'cover', position INTEGER NOT NULL DEFAULT 1, published BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
    `);
    return;
  }

  await clientPromise;
  await Promise.all([
    collection("admins").createIndex({ email: 1 }, { unique: true }),
    collection("page_content").createIndex({ locale: 1 }, { unique: true }),
    collection("articles").createIndex({ locale: 1, slug: 1 }, { unique: true }),
    collection("events").createIndex({ locale: 1, slug: 1 }, { unique: true }),
    collection("join_form_config").createIndex({ locale: 1 }, { unique: true }),
    collection("media").createIndex({ filename: 1 }, { unique: true }),
    collection("site_settings").createIndex({ key: 1 }, { unique: true }),
    collection("articles").createIndex({ locale: 1, published: 1, published_at: -1 }),
    collection("events").createIndex({ locale: 1, published: 1, starts_at: 1 }),
    collection("submissions").createIndex({ created_at: -1 }),
    collection("homepage_slides").createIndex({ locale: 1, published: 1, position: 1 }),
    collection("articles").createIndex({ image_url: 1 }),
    collection("events").createIndex({ image_url: 1 }),
    collection("homepage_slides").createIndex({ image_url: 1 }),
  ]);
}

export async function initializeDatabase() {
  await initializeCollections();

  for (const locale of ["hi", "en"]) {
    if (!(await findOne("join_form_config", { locale }))) {
      await insertOne("join_form_config", {
        locale,
        definition: defaultJoinForm(locale),
      });
    }
  }

  for (const page of defaultPageContent) {
    const existing = await findOne("page_content", { locale: page.locale });
    if (!existing) {
      await insertOne("page_content", {
        ...page,
        hero_image: "",
        history_image: "/assets/images/party-announcement.webp",
        president_image: "/assets/images/president-profile.webp",
      });
      continue;
    }

    const updates = {};
    for (const field of [
      "about_title",
      "about_text",
      "join_title",
      "join_text",
      "history_image",
      "history_title",
      "history_text",
      "commitments_text",
      "ideology_text",
      "message_text",
      "president_title",
      "president_image",
      "president_text",
    ]) {
      if (!existing[field]) {
        updates[field] = field === "history_image"
          ? "/assets/images/party-announcement.webp"
          : field === "president_image"
            ? "/assets/images/president-profile.webp"
            : page[field];
      }
    }
    if (Object.keys(updates).length) await updateOne("page_content", { locale: page.locale }, { $set: updates });
  }

  const slideDefaultsInitialized = await findOne("site_settings", { key: "homepage_slides_initialized" });
  if (!slideDefaultsInitialized && await countDocuments("homepage_slides") === 0) {
    const slides = [
      {
        image: "/assets/images/home-slide-1.webp",
        fit: "contain",
        hiTitle: "भारतीय राष्ट्रीय लोकतांत्रिक जनता पार्टी",
        hiCaption: "समृद्ध भारत, सशक्त किसान और शक्तिशाली युवा।",
        enTitle: "Bharatiya Rashtriya Loktantrik Janata Party",
        enCaption: "A prosperous India, empowered farmers and confident young people.",
      },
      {
        image: "/assets/images/home-slide-2.webp",
        fit: "cover",
        hiTitle: "जनता की आवाज़, लोकतंत्र का विश्वास",
        hiCaption: "जनता की पार्टी, जनता के साथ।",
        enTitle: "The people's voice. Democracy's promise.",
        enCaption: "A people's party, standing with the people.",
      },
      {
        image: "/assets/images/home-slide-3.webp",
        fit: "cover",
        hiTitle: "पटना में पार्टी गठन की घोषणा",
        hiCaption: "भारतीय राष्ट्रीय लोकतांत्रिक जनता पार्टी का शुभारंभ।",
        enTitle: "Party announced in Patna",
        enCaption: "The launch of the Bharatiya Rashtriya Loktantrik Janata Party.",
      },
      {
        image: "/assets/images/home-slide-4.webp",
        fit: "cover",
        hiTitle: "लोकतंत्र और जनभागीदारी",
        hiCaption: "जनसेवा के संकल्प के साथ एक नई शुरुआत।",
        enTitle: "Democracy through participation",
        enCaption: "A new beginning with a commitment to public service.",
      },
      {
        image: "/assets/images/home-slide-5.webp",
        fit: "cover",
        hiTitle: "बदलेगा भारत, बदलेगी राजनीति",
        hiCaption: "जन-जन की भागीदारी से बनेगा नया भारत।",
        enTitle: "India will change. Politics will change.",
        enCaption: "Building a new India through everyone's participation.",
      },
    ];
    for (const [index, slide] of slides.entries()) {
      for (const localized of [
        { locale: "hi", title: slide.hiTitle, caption: slide.hiCaption },
        { locale: "en", title: slide.enTitle, caption: slide.enCaption },
      ]) {
        await insertOne("homepage_slides", {
          ...localized,
          image_url: slide.image,
          image_fit: slide.fit,
          position: index + 1,
          published: true,
        });
      }
    }
  }
  if (!slideDefaultsInitialized) {
    await insertOne("site_settings", {
      key: "homepage_slides_initialized",
      value: "true",
    });
  }

  if (await countDocuments("admins") === 0) {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !password || password.length < 14) {
      throw new Error("Set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 14 characters before first startup.");
    }
    await insertOne("admins", { email, password_hash: await bcrypt.hash(password, 12) });
    console.info(`Created initial administrator account for ${email}.`);
  }
}
