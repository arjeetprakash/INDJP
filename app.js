import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import cookieParser from "cookie-parser";
import express from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import multer from "multer";
import sharp from "sharp";
import { initializeDatabase, isLocalDatabase, pool } from "./db.js";
import { getLocale, locales } from "./locales.js";
import { cleanText, parseEventDate, safeImageUrl, slugify } from "./content-utils.js";
import { defaultJoinForm, validateJoinFormDefinition } from "./form-config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PgSession = connectPgSimple(session);
const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "uploads"));
const port = Number(process.env.PORT || 3000);
const allowedLocales = new Set(["hi", "en"]);

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  throw new Error("SESSION_SECRET must contain at least 32 characters.");
}

await fs.mkdir(uploadDir, { recursive: true });

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", "https:", "data:"],
        styleSrc: ["'self'"],
        scriptSrc: ["'self'"],
        upgradeInsecureRequests: [],
      },
    },
    crossOriginEmbedderPolicy: false,
  }),
);
app.use(express.urlencoded({ extended: false, limit: "30kb" }));
app.use(cookieParser());
const sessionStore = isLocalDatabase
  ? new session.MemoryStore()
  : new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true });

app.use(
  session({
    store: sessionStore,
    name: "indjp.sid",
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 1000 * 60 * 60 * 8,
    },
  }),
);
app.use("/media", express.static(uploadDir, { maxAge: "1d", immutable: true }));
app.use(
  "/assets",
  express.static(path.join(__dirname, "public"), {
    maxAge: process.env.NODE_ENV === "production" ? "1h" : 0,
  }),
);

app.use((req, res, next) => {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  }
  res.locals.csrfToken = req.session.csrfToken;
  res.locals.adminUser = req.session.adminUser || null;
  res.locals.currentPath = req.path;
  next();
});

function csrfProtection(req, res, next) {
  const token = req.body?._csrf;
  const sessionToken = req.session.csrfToken;
  if (
    typeof token !== "string" ||
    typeof sessionToken !== "string" ||
    token.length !== sessionToken.length ||
    !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(sessionToken))
  ) {
    if (req.path === "/admin/media/upload" && req.accepts("json")) {
      return res.status(403).json({ error: "Your session expired. Reload the page and try again." });
    }
    return res.status(403).render("error", {
      title: "Request could not be verified",
      message: "Please reload the page and submit the form again.",
      locale: req.locale || "hi",
      t: locales[req.locale || "hi"],
    });
  }
  next();
}

app.use((req, res, next) => {
  req.locale = getLocale(req.cookies.locale);
  res.locals.locale = req.locale;
  res.locals.t = locales[req.locale];
  next();
});

function requireAdmin(req, res, next) {
  if (!req.session.adminUser) return res.redirect("/admin/login");
  next();
}

function contentLocale(req) {
  return allowedLocales.has(req.body.locale) ? req.body.locale : req.locale;
}

function hasValidImageUrl(value) {
  const input = cleanText(value, 500);
  return !input || Boolean(safeImageUrl(input));
}

async function getPageContent(locale) {
  const result = await pool.query("SELECT * FROM page_content WHERE locale = $1", [locale]);
  return result.rows[0];
}

async function renderPublic(res, view, data = {}) {
  const locale = data.locale || "hi";
  const page = data.page || (await getPageContent(locale));
  return res.render(view, {
    ...data,
    page,
    locale,
    t: locales[locale],
    currentPath: res.locals.currentPath,
    csrfToken: res.locals.csrfToken,
  });
}

app.get("/", async (req, res, next) => {
  try {
    const [page, slides] = await Promise.all([
      getPageContent(req.locale),
      pool.query(
        `SELECT id, title, caption, image_url, image_fit
         FROM homepage_slides WHERE locale=$1 AND published=TRUE
         ORDER BY position ASC, id ASC`,
        [req.locale],
      ),
    ]);
    await renderPublic(res, "home", {
      locale: req.locale,
      page,
      slides: slides.rows,
      title: page.hero_title,
    });
  } catch (error) {
    next(error);
  }
});

app.get("/language/:locale", async (req, res, next) => {
  const locale = getLocale(req.params.locale);
  res.cookie("locale", locale, {
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 24 * 365,
  });
  const referer = req.get("referer");
  let destination = "/";
  let url;
  try {
    url = new URL(referer);
  } catch {
    url = null;
  }
  if (url && url.origin === `${req.protocol}://${req.get("host")}`) {
    destination = `${url.pathname}${url.search}`;
    const detailRoute = url.pathname.match(/^\/(news|events)\/([^/]+)\/?$/);
    if (detailRoute) {
      let slug;
      try {
        slug = decodeURIComponent(detailRoute[2]);
      } catch {
        destination = `/${detailRoute[1]}`;
      }
      if (slug) {
        try {
          const table = detailRoute[1] === "news" ? "articles" : "events";
          const result = await pool.query(
            `SELECT 1 FROM ${table} WHERE locale=$1 AND slug=$2 AND published=TRUE`,
            [locale, slug],
          );
          if (!result.rowCount) destination = `/${detailRoute[1]}`;
        } catch (error) {
          return next(error);
        }
      }
    }
  }
  res.redirect(destination);
});

app.get("/news", async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT title, slug, summary, image_url, published_at
       FROM articles WHERE locale = $1 AND published = TRUE
       ORDER BY COALESCE(published_at, created_at) DESC`,
      [req.locale],
    );
    await renderPublic(res, "listing", {
      locale: req.locale,
      title: locales[req.locale].latestNews,
      items: result.rows,
      itemType: "news",
    });
  } catch (error) {
    next(error);
  }
});

app.get("/news/:slug", async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT title, slug, summary, body, image_url, published_at
       FROM articles WHERE locale = $1 AND slug = $2 AND published = TRUE`,
      [req.locale, cleanText(req.params.slug, 120)],
    );
    if (!result.rowCount) return res.status(404).render("error", {
      title: locales[req.locale].notFound,
      message: locales[req.locale].notFound,
      locale: req.locale,
      t: locales[req.locale],
    });
    await renderPublic(res, "article", {
      locale: req.locale,
      title: result.rows[0].title,
      item: result.rows[0],
      itemType: "news",
    });
  } catch (error) {
    next(error);
  }
});

app.get("/events", async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT title, slug, summary, body, image_url, location, starts_at
       FROM events WHERE locale = $1 AND published = TRUE
         AND (starts_at IS NULL OR starts_at >= NOW())
       ORDER BY starts_at ASC NULLS LAST`,
      [req.locale],
    );
    await renderPublic(res, "listing", {
      locale: req.locale,
      title: locales[req.locale].upcomingEvents,
      items: result.rows,
      itemType: "events",
    });
  } catch (error) {
    next(error);
  }
});

app.get("/events/:slug", async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT title, slug, summary, body, image_url, location, starts_at
       FROM events WHERE locale = $1 AND slug = $2 AND published = TRUE`,
      [req.locale, cleanText(req.params.slug, 120)],
    );
    if (!result.rowCount) return res.status(404).render("error", {
      title: locales[req.locale].notFound,
      message: locales[req.locale].notFound,
      locale: req.locale,
      t: locales[req.locale],
    });
    await renderPublic(res, "article", {
      locale: req.locale,
      title: result.rows[0].title,
      item: result.rows[0],
      itemType: "events",
    });
  } catch (error) {
    next(error);
  }
});

app.get("/join", async (req, res, next) => {
  try {
    const formResult = await pool.query(
      "SELECT definition FROM join_form_config WHERE locale=$1",
      [req.locale],
    );
    await renderPublic(res, "form", {
      locale: req.locale,
      title: locales[req.locale].join,
      formType: "membership",
      intro: locales[req.locale].membershipIntro,
      definition: formResult.rows[0]?.definition || defaultJoinForm(req.locale),
      formValues: {},
      error: null,
    });
  } catch (error) {
    next(error);
  }
});

app.get("/contact", async (req, res, next) => {
  try {
    await renderPublic(res, "form", {
      locale: req.locale,
      title: locales[req.locale].contact,
      formType: "contact",
      intro: locales[req.locale].contactIntro,
      formValues: {},
      error: null,
    });
  } catch (error) {
    next(error);
  }
});

app.get("/privacy", async (req, res, next) => {
  try {
    await renderPublic(res, "privacy", {
      locale: req.locale,
      title: locales[req.locale].privacy,
    });
  } catch (error) {
    next(error);
  }
});

const submissionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

app.post(["/join", "/contact"], submissionLimiter, csrfProtection, async (req, res, next) => {
  try {
    const kind = req.path === "/join" ? "membership" : "contact";
    let definition = null;
    let values = {};
    let answers = [];
    let invalid = false;
    if (kind === "membership") {
      const formResult = await pool.query(
        "SELECT definition FROM join_form_config WHERE locale=$1",
        [req.locale],
      );
      definition = formResult.rows[0]?.definition || defaultJoinForm(req.locale);
      for (const section of definition.sections) {
        for (const field of section.fields) {
          const limit = field.type === "textarea" ? 3000 : 500;
          const submittedValue = cleanText(req.body[field.key], limit);
          const value = field.type === "email" ? submittedValue.toLowerCase() : submittedValue;
          values[field.key] = value;
          if (field.required && !value) invalid = true;
          if (value && field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) invalid = true;
          if (value && field.type === "select" && !field.options.includes(value)) invalid = true;
          if (value) answers.push({ section: section.title, label: field.label, value });
        }
      }
    } else {
      values = {
        name: cleanText(req.body.name, 120),
        email: cleanText(req.body.email, 254).toLowerCase(),
        phone: cleanText(req.body.phone, 40),
        location: cleanText(req.body.location, 120),
        message: cleanText(req.body.message, 3000),
      };
      answers = [
        ["Name", values.name],
        ["Email", values.email],
        ["Phone", values.phone],
        ["Location", values.location],
        ["Message", values.message],
      ]
        .filter(([, value]) => value)
        .map(([label, value]) => ({ section: "Contact", label, value }));
      invalid =
        !values.name ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email);
    }

    if (req.body.consent !== "yes") invalid = true;
    if (invalid) {
      return res.status(400).render("form", {
        title: locales[req.locale][kind === "membership" ? "join" : "contact"],
        intro: locales[req.locale][kind === "membership" ? "membershipIntro" : "contactIntro"],
        formType: kind,
        definition,
        formValues: req.body,
        error: req.locale === "hi"
          ? "कृपया आवश्यक जानकारी जाँचें, मान्य ईमेल दर्ज करें और सहमति दें।"
          : "Please check required fields, enter a valid email address and provide consent.",
        locale: req.locale,
        t: locales[req.locale],
        page: await getPageContent(req.locale),
      });
    }
    await pool.query(
      `INSERT INTO submissions
       (kind, locale, name, email, phone, location, message, answers, consent_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, NOW())`,
      [
        kind,
        req.locale,
        values.name || "",
        values.email || "",
        values.phone || "",
        values.location || "",
        values.message || "",
        JSON.stringify(answers),
      ],
    );
    await renderPublic(res, "success", {
      locale: req.locale,
      title: locales[req.locale][kind === "membership" ? "join" : "contact"],
    });
  } catch (error) {
    next(error);
  }
});

app.get("/admin", requireAdmin, (req, res) => res.redirect("/admin/dashboard"));

async function getJoinFormDefinitions() {
  const result = await pool.query(
    "SELECT locale, definition FROM join_form_config ORDER BY locale",
  );
  const definitions = Object.fromEntries(
    result.rows.map((row) => [row.locale, row.definition]),
  );
  return {
    hi: definitions.hi || defaultJoinForm("hi"),
    en: definitions.en || defaultJoinForm("en"),
  };
}

app.get("/admin/join-form", requireAdmin, async (req, res, next) => {
  try {
    res.render("admin/join-form", {
      definitions: await getJoinFormDefinitions(),
      notice: req.query.saved === "1",
      error: null,
      locale: req.query.locale === "en" ? "en" : "hi",
    });
  } catch (error) {
    next(error);
  }
});

app.post("/admin/join-form", requireAdmin, csrfProtection, async (req, res, next) => {
  const locale = allowedLocales.has(req.body.locale) ? req.body.locale : "";
  let submitted;
  try {
    submitted = JSON.parse(req.body.definition);
  } catch {
    submitted = null;
  }
  const { definition, error } = validateJoinFormDefinition(submitted);
  if (!locale || error) {
    let existing;
    try {
      existing = await getJoinFormDefinitions();
    } catch (databaseError) {
      return next(databaseError);
    }
    return res.status(400).render("admin/join-form", {
      definitions: {
        ...existing,
        ...(locale && definition ? { [locale]: definition } : {}),
      },
      notice: false,
      error: error || "Choose a language for this form.",
      locale: locale || "hi",
    });
  }
  try {
    await pool.query(
      `INSERT INTO join_form_config (locale, definition, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (locale) DO UPDATE
       SET definition=EXCLUDED.definition, updated_at=NOW()`,
      [locale, JSON.stringify(definition)],
    );
    res.redirect(`/admin/join-form?saved=1&locale=${locale}`);
  } catch (databaseError) {
    next(databaseError);
  }
});

app.get("/admin/login", (req, res) => {
  if (req.session.adminUser) return res.redirect("/admin/dashboard");
  res.render("admin/login", { error: null });
});

app.post(
  "/admin/login",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  }),
  csrfProtection,
  async (req, res, next) => {
    try {
      const email = cleanText(req.body.email, 254).toLowerCase();
      const result = await pool.query("SELECT id, email, password_hash FROM admins WHERE email = $1", [email]);
      const valid = result.rowCount
        ? await bcrypt.compare(String(req.body.password || ""), result.rows[0].password_hash)
        : await bcrypt.compare(String(req.body.password || ""), "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid");
      if (!valid || !result.rowCount) {
        return res.status(401).render("admin/login", {
          error: "Email or password is incorrect.",
        });
      }
      await new Promise((resolve, reject) =>
        req.session.regenerate((error) => (error ? reject(error) : resolve())),
      );
      req.session.adminUser = { id: result.rows[0].id, email: result.rows[0].email };
      req.session.csrfToken = crypto.randomBytes(32).toString("hex");
      res.redirect("/admin/dashboard");
    } catch (error) {
      next(error);
    }
  },
);

app.post("/admin/logout", requireAdmin, csrfProtection, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie("indjp.sid");
    res.redirect("/");
  });
});

app.get("/admin/dashboard", requireAdmin, async (req, res, next) => {
  try {
    const [articles, events, submissions, media, slides] = await Promise.all([
      pool.query("SELECT COUNT(*)::int AS count FROM articles"),
      pool.query("SELECT COUNT(*)::int AS count FROM events"),
      pool.query("SELECT COUNT(*)::int AS count FROM submissions"),
      pool.query("SELECT COUNT(*)::int AS count FROM media"),
      pool.query("SELECT COUNT(*)::int AS count FROM homepage_slides"),
    ]);
    res.render("admin/dashboard", {
      counts: {
        articles: articles.rows[0].count,
        events: events.rows[0].count,
        submissions: submissions.rows[0].count,
        media: media.rows[0].count,
        slides: slides.rows[0].count,
      },
    });
  } catch (error) {
    next(error);
  }
});

app.get("/admin/content", requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM page_content ORDER BY locale");
    res.render("admin/content", {
      pages: result.rows,
      notice: null,
      querySaved: req.query.saved === "1",
    });
  } catch (error) {
    next(error);
  }
});

async function getMediaLibrary() {
  const imageDirectory = path.join(__dirname, "public", "images");
  const files = await fs.readdir(imageDirectory, { withFileTypes: true });
  const images = files
    .filter((file) => file.isFile() && /\.(?:webp|png|jpe?g|avif)$/i.test(file.name))
    .map((file) => ({
      url: `/assets/images/${encodeURIComponent(file.name)}`,
      name: file.name,
      source: "Site image",
      removable: false,
    }));
  const uploaded = await pool.query(
    "SELECT id, filename, alt_text FROM media ORDER BY created_at DESC",
  );
  images.push(
    ...uploaded.rows.map((item) => ({
      id: item.id,
      url: `/media/${encodeURIComponent(item.filename)}`,
      name: item.alt_text || item.filename,
      source: "Uploaded",
      removable: true,
    })),
  );
  const referenced = await pool.query(`
    SELECT image_url AS url FROM articles WHERE image_url <> ''
    UNION SELECT image_url FROM events WHERE image_url <> ''
    UNION SELECT image_url FROM homepage_slides WHERE image_url <> ''
    UNION SELECT hero_image FROM page_content WHERE hero_image <> ''
    UNION SELECT history_image FROM page_content WHERE history_image <> ''
    UNION SELECT president_image FROM page_content WHERE president_image <> ''
  `);
  const knownUrls = new Set(images.map((image) => image.url));
  for (const { url } of referenced.rows) {
    if (knownUrls.has(url)) continue;
    images.push({
      url,
      name: url.split("/").pop() || url,
      source: "Used on site",
      removable: false,
    });
    knownUrls.add(url);
  }
  return images;
}

app.get("/admin/media", requireAdmin, async (req, res, next) => {
  try {
    res.render("admin/media", {
      images: await getMediaLibrary(),
      notice: req.query.uploaded === "1" ? "Image uploaded and added to your gallery." : null,
      queryDeleted: req.query.deleted === "1",
    });
  } catch (error) {
    next(error);
  }
});

app.get("/admin/media/library", requireAdmin, async (_req, res, next) => {
  try {
    res.json({ images: await getMediaLibrary() });
  } catch (error) {
    next(error);
  }
});

app.get("/admin/slides", requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT * FROM homepage_slides ORDER BY locale, position ASC, id ASC`,
    );
    res.render("admin/slides", {
      slides: result.rows,
      notice: req.query.saved === "1" ? "Homepage slideshow updated." : null,
    });
  } catch (error) {
    next(error);
  }
});

app.get("/admin/slides/new", requireAdmin, (_req, res) => {
  res.render("admin/slide-form", { slide: null, error: null });
});

app.get("/admin/slides/:id/edit", requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM homepage_slides WHERE id=$1", [req.params.id]);
    if (!result.rowCount) return res.sendStatus(404);
    res.render("admin/slide-form", { slide: result.rows[0], error: null });
  } catch (error) {
    next(error);
  }
});

function readSlideForm(body) {
  const imageUrlInput = cleanText(body.image_url, 500);
  const position = Number(body.position);
  const locale = body.locale === "en" ? "en" : body.locale === "hi" ? "hi" : "";
  const imageFit = body.image_fit === "contain" ? "contain" : body.image_fit === "cover" ? "cover" : "";
  const values = {
    locale,
    title: cleanText(body.title, 180),
    caption: cleanText(body.caption, 500),
    image_url: safeImageUrl(imageUrlInput),
    image_fit: imageFit,
    position,
    published: body.published === "on",
  };
  const error = !locale
    ? "Choose Hindi or English for this slide."
    : !values.title
      ? "A slide title is required."
      : !hasValidImageUrl(imageUrlInput) || !values.image_url
        ? "Provide a valid local image path or HTTPS image URL."
        : !imageFit
          ? "Choose how the image should fit."
          : !Number.isSafeInteger(position) || position < 1 || position > 10000
            ? "Order must be a whole number between 1 and 10,000."
            : null;
  return { values, error };
}

app.post("/admin/slides", requireAdmin, csrfProtection, async (req, res, next) => {
  const { values, error } = readSlideForm(req.body);
  if (error) {
    return res.status(400).render("admin/slide-form", {
      slide: { ...req.body, ...values },
      error,
    });
  }
  try {
    await pool.query(
      `INSERT INTO homepage_slides
       (locale,title,caption,image_url,image_fit,position,published)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        values.locale,
        values.title,
        values.caption,
        values.image_url,
        values.image_fit,
        values.position,
        values.published,
      ],
    );
    res.redirect("/admin/slides?saved=1");
  } catch (error) {
    next(error);
  }
});

app.post("/admin/slides/:id", requireAdmin, csrfProtection, async (req, res, next) => {
  const { values, error } = readSlideForm(req.body);
  if (error) {
    return res.status(400).render("admin/slide-form", {
      slide: { ...req.body, ...values, id: req.params.id },
      error,
    });
  }
  try {
    const result = await pool.query(
      `UPDATE homepage_slides SET
       locale=$2,title=$3,caption=$4,image_url=$5,image_fit=$6,position=$7,
       published=$8,updated_at=NOW() WHERE id=$1`,
      [
        req.params.id,
        values.locale,
        values.title,
        values.caption,
        values.image_url,
        values.image_fit,
        values.position,
        values.published,
      ],
    );
    if (!result.rowCount) return res.sendStatus(404);
    res.redirect("/admin/slides?saved=1");
  } catch (error) {
    next(error);
  }
});

app.post("/admin/slides/:id/delete", requireAdmin, csrfProtection, async (req, res, next) => {
  try {
    await pool.query("DELETE FROM homepage_slides WHERE id=$1", [req.params.id]);
    res.redirect("/admin/slides?saved=1");
  } catch (error) {
    next(error);
  }
});

app.post("/admin/content", requireAdmin, csrfProtection, async (req, res, next) => {
  try {
    const locale = contentLocale(req);
    const heroImageInput = cleanText(req.body.hero_image, 500);
    const values = {
      hero_title: cleanText(req.body.hero_title, 180),
      hero_text: cleanText(req.body.hero_text, 1200),
      hero_cta: cleanText(req.body.hero_cta, 80),
      hero_image: safeImageUrl(heroImageInput),
      history_image: safeImageUrl(cleanText(req.body.history_image, 500)),
      about_title: cleanText(req.body.about_title, 180),
      about_text: cleanText(req.body.about_text, 3000),
      commitments_text: cleanText(req.body.commitments_text, 6000),
      ideology_text: cleanText(req.body.ideology_text, 1200),
      message_text: cleanText(req.body.message_text, 500),
      history_title: cleanText(req.body.history_title, 180),
      history_text: cleanText(req.body.history_text, 12000),
      join_title: cleanText(req.body.join_title, 180),
      join_text: cleanText(req.body.join_text, 1200),
      president_title: cleanText(req.body.president_title, 180),
      president_image: safeImageUrl(cleanText(req.body.president_image, 500)),
      president_text: cleanText(req.body.president_text, 12000),
    };
    const invalidImages = ["hero_image", "history_image", "president_image"].filter(
      (field) => !hasValidImageUrl(req.body[field]),
    );
    if (
      Object.entries(values).some(
        ([key, value]) =>
          !["hero_image", "history_image", "president_image"].includes(key) && !value,
      ) ||
      invalidImages.length
    ) {
      return res.status(400).render("admin/content", {
        pages: (await pool.query("SELECT * FROM page_content ORDER BY locale")).rows.map((page) =>
          page.locale === locale
            ? { ...page, ...values, hero_image: heroImageInput }
            : page,
        ),
        media: (await pool.query("SELECT id, filename, alt_text FROM media ORDER BY created_at DESC LIMIT 100")).rows,
        notice: invalidImages.length
          ? `Use a valid local media path or HTTPS image URL for: ${invalidImages.join(", ")}.`
          : "Please complete all text fields.",
        querySaved: false,
        queryUploaded: false,
        queryDeleted: false,
      });
    }
    await pool.query(
      `UPDATE page_content SET
       hero_title=$2, hero_text=$3, hero_cta=$4, hero_image=$5, history_image=$6,
       about_title=$7, about_text=$8, commitments_text=$9, ideology_text=$10,
       message_text=$11, history_title=$12, history_text=$13,
       join_title=$14, join_text=$15, president_title=$16, president_image=$17,
       president_text=$18, updated_at=NOW()
       WHERE locale=$1`,
      [locale, ...Object.values(values)],
    );
    res.redirect("/admin/content?saved=1");
  } catch (error) {
    next(error);
  }
});

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.mimetype)) {
      const error = new Error("Upload a JPG, PNG, WebP or AVIF image.");
      error.statusCode = 400;
      return callback(error);
    }
    callback(null, true);
  },
});

app.post("/admin/media", requireAdmin, imageUpload.single("image"), csrfProtection, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).redirect("/admin/media");
    await storeUploadedImage(req.file, req.body.alt_text);
    res.redirect("/admin/media?uploaded=1");
  } catch (error) {
    next(error);
  }
});

async function storeUploadedImage(file, altText) {
  const filename = `${crypto.randomUUID()}.webp`;
  const output = await sharp(file.buffer, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: 2200, height: 1600, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 84 })
    .toBuffer();
  await fs.writeFile(path.join(uploadDir, filename), output, { flag: "wx" });
  const result = await pool.query(
    "INSERT INTO media (filename, alt_text) VALUES ($1, $2) RETURNING id, filename, alt_text",
    [filename, cleanText(altText, 200)],
  );
  const image = result.rows[0];
  return {
    id: image.id,
    url: `/media/${encodeURIComponent(image.filename)}`,
    name: image.alt_text || image.filename,
    source: "Uploaded",
    removable: true,
  };
}

app.post(
  "/admin/media/upload",
  requireAdmin,
  imageUpload.single("image"),
  csrfProtection,
  async (req, res, next) => {
    try {
      if (!req.file) return res.status(400).json({ error: "Choose an image to upload." });
      const image = await storeUploadedImage(req.file, req.body.alt_text);
      res.status(201).json({ image });
    } catch (error) {
      next(error);
    }
  },
);

app.post("/admin/media/:id/delete", requireAdmin, csrfProtection, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT filename FROM media WHERE id=$1", [req.params.id]);
    if (!result.rowCount) return res.redirect("/admin/media");
    const imageUrl = `/media/${result.rows[0].filename}`;
    const references = await pool.query(
      `SELECT
        EXISTS (SELECT 1 FROM page_content WHERE hero_image=$1)
        OR EXISTS (SELECT 1 FROM page_content WHERE history_image=$1)
        OR EXISTS (SELECT 1 FROM page_content WHERE president_image=$1)
        OR EXISTS (SELECT 1 FROM articles WHERE image_url=$1)
        OR EXISTS (SELECT 1 FROM events WHERE image_url=$1)
        OR EXISTS (SELECT 1 FROM homepage_slides WHERE image_url=$1) AS in_use`,
      [imageUrl],
    );
    if (references.rows[0].in_use) {
      return res.status(409).render("error", {
        title: "Image is in use",
        message: "Remove this image from homepage, news and event content before deleting it.",
        locale: req.locale,
        t: locales[req.locale],
      });
    }
    await pool.query("DELETE FROM media WHERE id=$1", [req.params.id]);
    await fs.rm(path.join(uploadDir, result.rows[0].filename), { force: true });
    res.redirect("/admin/media?deleted=1");
  } catch (error) {
    next(error);
  }
});

app.get("/admin/articles", requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      "SELECT id, locale, title, slug, published, updated_at FROM articles ORDER BY updated_at DESC",
    );
    res.render("admin/items", { kind: "article", items: result.rows });
  } catch (error) {
    next(error);
  }
});

app.get("/admin/articles/new", requireAdmin, (_req, res) => {
  res.render("admin/item-form", { kind: "article", item: null, error: null });
});

app.get("/admin/articles/:id/edit", requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM articles WHERE id=$1", [req.params.id]);
    if (!result.rowCount) return res.sendStatus(404);
    res.render("admin/item-form", { kind: "article", item: result.rows[0], error: null });
  } catch (error) {
    next(error);
  }
});

app.post("/admin/articles", requireAdmin, csrfProtection, async (req, res, next) => {
  try {
    const locale = contentLocale(req);
    const title = cleanText(req.body.title, 180);
    const body = cleanText(req.body.body, 12000);
    const imageUrl = safeImageUrl(req.body.image_url);
    if (!title || !body || !hasValidImageUrl(req.body.image_url)) {
      return res.status(400).render("admin/item-form", {
        kind: "article",
        item: req.body,
        error: !title || !body
          ? "Title and article text are required."
          : "Use a valid local media path or HTTPS image URL.",
      });
    }
    const published = req.body.published === "on";
    await pool.query(
      `INSERT INTO articles (locale,title,slug,summary,body,image_url,published,published_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,CASE WHEN $7 THEN NOW() ELSE NULL END)`,
      [
        locale,
        title,
        slugify(req.body.slug || title),
        cleanText(req.body.summary, 500),
        body,
        imageUrl,
        published,
      ],
    );
    res.redirect("/admin/articles");
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).render("admin/item-form", {
        kind: "article",
        item: req.body,
        error: "That URL slug is already in use for this language.",
      });
    }
    next(error);
  }
});

app.post("/admin/articles/:id", requireAdmin, csrfProtection, async (req, res, next) => {
  try {
    const locale = contentLocale(req);
    const title = cleanText(req.body.title, 180);
    const body = cleanText(req.body.body, 12000);
    const imageUrl = safeImageUrl(req.body.image_url);
    if (!title || !body || !hasValidImageUrl(req.body.image_url)) {
      return res.status(400).render("admin/item-form", {
        kind: "article",
        item: { ...req.body, id: req.params.id },
        error: !title || !body
          ? "Title and article text are required."
          : "Use a valid local media path or HTTPS image URL.",
      });
    }
    const published = req.body.published === "on";
    await pool.query(
      `UPDATE articles SET locale=$2,title=$3,slug=$4,summary=$5,body=$6,image_url=$7,
       published=$8,published_at=CASE WHEN $8 THEN COALESCE(published_at,NOW()) ELSE NULL END,
       updated_at=NOW() WHERE id=$1`,
      [
        req.params.id,
        locale,
        title,
        slugify(req.body.slug || title),
        cleanText(req.body.summary, 500),
        body,
        imageUrl,
        published,
      ],
    );
    res.redirect("/admin/articles");
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).render("admin/item-form", {
        kind: "article",
        item: { ...req.body, id: req.params.id },
        error: "That URL slug is already in use for this language.",
      });
    }
    next(error);
  }
});

app.post("/admin/articles/:id/delete", requireAdmin, csrfProtection, async (req, res, next) => {
  try {
    await pool.query("DELETE FROM articles WHERE id=$1", [req.params.id]);
    res.redirect("/admin/articles");
  } catch (error) {
    next(error);
  }
});

app.get("/admin/events", requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query(
      "SELECT id, locale, title, slug, published, updated_at FROM events ORDER BY updated_at DESC",
    );
    res.render("admin/items", { kind: "event", items: result.rows });
  } catch (error) {
    next(error);
  }
});

app.get("/admin/events/new", requireAdmin, (_req, res) => {
  res.render("admin/item-form", { kind: "event", item: null, error: null });
});

app.get("/admin/events/:id/edit", requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM events WHERE id=$1", [req.params.id]);
    if (!result.rowCount) return res.sendStatus(404);
    res.render("admin/item-form", { kind: "event", item: result.rows[0], error: null });
  } catch (error) {
    next(error);
  }
});

app.post("/admin/events", requireAdmin, csrfProtection, async (req, res, next) => {
  try {
    const locale = contentLocale(req);
    const title = cleanText(req.body.title, 180);
    const body = cleanText(req.body.body, 12000);
    if (!title || !body) {
      return res.status(400).render("admin/item-form", {
        kind: "event",
        item: req.body,
        error: "Title and event details are required.",
      });
    }
    const startsAt = parseEventDate(req.body.starts_at);
    const imageUrl = safeImageUrl(req.body.image_url);
    if (startsAt === undefined || !hasValidImageUrl(req.body.image_url)) {
      return res.status(400).render("admin/item-form", {
        kind: "event",
        item: req.body,
        error: startsAt === undefined
          ? "Enter a valid event date and time."
          : "Use a valid local media path or HTTPS image URL.",
      });
    }
    await pool.query(
      `INSERT INTO events (locale,title,slug,summary,body,location,starts_at,image_url,published)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        locale,
        title,
        slugify(req.body.slug || title),
        cleanText(req.body.summary, 500),
        body,
        cleanText(req.body.location, 180),
        startsAt,
        imageUrl,
        req.body.published === "on",
      ],
    );
    res.redirect("/admin/events");
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).render("admin/item-form", {
        kind: "event",
        item: req.body,
        error: "That URL slug is already in use for this language.",
      });
    }
    next(error);
  }
});

app.post("/admin/events/:id", requireAdmin, csrfProtection, async (req, res, next) => {
  try {
    const title = cleanText(req.body.title, 180);
    const body = cleanText(req.body.body, 12000);
    const startsAt = parseEventDate(req.body.starts_at);
    const imageUrl = safeImageUrl(req.body.image_url);
    if (!title || !body || startsAt === undefined || !hasValidImageUrl(req.body.image_url)) {
      return res.status(400).render("admin/item-form", {
        kind: "event",
        item: { ...req.body, id: req.params.id },
        error: startsAt === undefined
          ? "Enter a valid event date and time."
          : (!title || !body
            ? "Title and event details are required."
            : "Use a valid local media path or HTTPS image URL."),
      });
    }
    await pool.query(
      `UPDATE events SET locale=$2,title=$3,slug=$4,summary=$5,body=$6,location=$7,
       starts_at=$8,image_url=$9,published=$10,updated_at=NOW() WHERE id=$1`,
      [
        req.params.id,
        contentLocale(req),
        title,
        slugify(req.body.slug || req.body.title),
        cleanText(req.body.summary, 500),
        body,
        cleanText(req.body.location, 180),
        startsAt,
        imageUrl,
        req.body.published === "on",
      ],
    );
    res.redirect("/admin/events");
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).render("admin/item-form", {
        kind: "event",
        item: { ...req.body, id: req.params.id },
        error: "That URL slug is already in use for this language.",
      });
    }
    next(error);
  }
});

app.post("/admin/events/:id/delete", requireAdmin, csrfProtection, async (req, res, next) => {
  try {
    await pool.query("DELETE FROM events WHERE id=$1", [req.params.id]);
    res.redirect("/admin/events");
  } catch (error) {
    next(error);
  }
});

app.get("/admin/submissions", requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM submissions ORDER BY created_at DESC LIMIT 500");
    res.render("admin/submissions", { items: result.rows });
  } catch (error) {
    next(error);
  }
});

app.post("/admin/submissions/:id/delete", requireAdmin, csrfProtection, async (req, res, next) => {
  try {
    await pool.query("DELETE FROM submissions WHERE id=$1", [req.params.id]);
    res.redirect("/admin/submissions");
  } catch (error) {
    next(error);
  }
});

app.get("/health", (_req, res) => res.status(200).send("ok"));

app.use((_req, res) => {
  res.status(404).render("error", {
    title: locales[res.locals.locale || "hi"].notFound,
    message: locales[res.locals.locale || "hi"].notFound,
    locale: res.locals.locale || "hi",
    t: locales[res.locals.locale || "hi"],
  });
});

app.use((error, req, res, _next) => {
  console.error(error);
  const jsonUpload = req.path === "/admin/media/upload" && req.accepts("json");
  if (error instanceof multer.MulterError) {
    const message = error.code === "LIMIT_FILE_SIZE"
      ? "Images must be 6 MB or smaller."
      : "The image could not be uploaded.";
    if (jsonUpload) return res.status(400).json({ error: message });
    return res.status(400).render("error", {
      title: "Upload failed",
      message,
      locale: req.locale || "hi",
      t: locales[req.locale || "hi"],
    });
  }
  if (error.statusCode === 400) {
    if (jsonUpload) return res.status(400).json({ error: error.message });
    return res.status(400).render("error", {
      title: "Upload failed",
      message: error.message,
      locale: req.locale || "hi",
      t: locales[req.locale || "hi"],
    });
  }
  if (jsonUpload) {
    return res.status(500).json({ error: "The image could not be saved. Please try again." });
  }
  res.status(500).render("error", {
    title: "Something went wrong",
    message: "The request could not be completed. Please try again later.",
    locale: req.locale || "hi",
    t: locales[req.locale || "hi"],
  });
});

await initializeDatabase();
app.listen(port, "0.0.0.0", () => {
  console.info(`INDJP site listening on port ${port}.`);
});
