require("dotenv").config();
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = __dirname;
const DATA_FILE = path.join(ROOT, "data", "site-data.json");
const REVIEW_SUBMISSIONS_FILE = path.join(ROOT, "data", "review-submissions.json");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const DATABASE_URI = String(process.env.MONGODB_URI || "").trim();
const DATABASE_NAME = String(process.env.MONGODB_DB_NAME || "bhagyashree_foundation_classes").trim();

let databaseClient = null;
let database = null;
let siteDataCache = null;
let reviewSubmissionsCache = { submissions: [] };

// Only a salted scrypt hash is stored here, not the plain password.
const PASSWORD_SALT = "e2ad5f612bc538bb825532c22a755816";
const PASSWORD_HASH = "b88a68af639f092134d6274f63713ba95367ac3a4e9762d8d556d054b5621e53c180c87a24e6cac073ce3d4a01d0f19f2699aa3c3f22b3d0675344b869b559bb";
const ENV_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const sessions = new Map();
const loginAttempts = new Map();
const reviewSubmitAttempts = new Map();
const REVIEW_COOKIE_NAME = "bfc_review_device";
const REVIEW_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
const REVIEW_CHALLENGE_TTL_MS = 10 * 60 * 1000;
const REVIEW_SECRET = process.env.REVIEW_SECRET || PASSWORD_HASH;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8"
};

function send(res, status, body, contentType = "application/json; charset=utf-8", extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    ...extraHeaders
  });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function readJsonBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Request is too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8") || "{}";
        resolve(JSON.parse(text));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function verifyPassword(password) {
  const supplied = String(password || "");
  if (ENV_ADMIN_PASSWORD) {
    const suppliedHash = crypto.createHash("sha256").update(supplied).digest();
    const expectedHash = crypto.createHash("sha256").update(ENV_ADMIN_PASSWORD).digest();
    return crypto.timingSafeEqual(suppliedHash, expectedHash);
  }
  const calculated = crypto.scryptSync(supplied, PASSWORD_SALT, 64);
  const expected = Buffer.from(PASSWORD_HASH, "hex");
  return calculated.length === expected.length && crypto.timingSafeEqual(calculated, expected);
}

function clientKey(req) {
  return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").split(",")[0].trim();
}

function canAttemptLogin(req) {
  const key = clientKey(req);
  const now = Date.now();
  const record = loginAttempts.get(key) || { count: 0, resetAt: now + 10 * 60 * 1000 };
  if (now > record.resetAt) {
    record.count = 0;
    record.resetAt = now + 10 * 60 * 1000;
  }
  if (record.count >= 10) return false;
  record.count += 1;
  loginAttempts.set(key, record);
  return true;
}

function clearLoginAttempts(req) {
  loginAttempts.delete(clientKey(req));
}

function createSession() {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, Date.now() + SESSION_TTL_MS);
  return token;
}

function isAuthorized(req) {
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const expiry = sessions.get(token);
  if (!expiry) return false;
  if (expiry < Date.now()) {
    sessions.delete(token);
    return false;
  }
  sessions.set(token, Date.now() + SESSION_TTL_MS);
  return true;
}

function sanitizeText(value, max = 500) {
  return String(value == null ? "" : value).replace(/\0/g, "").slice(0, max);
}


function parseCookies(req) {
  const cookies = {};
  String(req.headers.cookie || "").split(";").forEach(part => {
    const index = part.indexOf("=");
    if (index < 0) return;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) return;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  });
  return cookies;
}

function hashValue(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

function normalizePersonName(value) {
  return sanitizeText(value, 80)
    .normalize("NFKD")
    .toLocaleLowerCase("en-IN")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function reviewCookieHeader(token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${REVIEW_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${REVIEW_COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`;
}

function getReviewDevice(req) {
  const cookies = parseCookies(req);
  let cookieToken = String(cookies[REVIEW_COOKIE_NAME] || "");
  let cookieHeader = "";

  if (!/^[a-f0-9]{48}$/.test(cookieToken)) {
    cookieToken = crypto.randomBytes(24).toString("hex");
    cookieHeader = reviewCookieHeader(cookieToken);
  }

  const browserDeviceId = sanitizeText(req.headers["x-review-device"], 120);
  const userAgent = sanitizeText(req.headers["user-agent"], 320);
  const deviceHash = hashValue(`${cookieToken}|${browserDeviceId}|${userAgent}`);

  return { deviceHash, cookieHeader };
}

function readReviewSubmissions() {
  return JSON.parse(JSON.stringify(reviewSubmissionsCache || { submissions: [] }));
}

async function writeReviewSubmissions(data) {
  const clean = {
    submissions: Array.isArray(data && data.submissions)
      ? data.submissions.map(item => ({ ...item }))
      : []
  };

  reviewSubmissionsCache = JSON.parse(JSON.stringify(clean));

  if (database) {
    const collection = database.collection("review_submissions");
    const ids = clean.submissions.map(item => item.id).filter(Boolean);

    if (ids.length) {
      await collection.deleteMany({ id: { $nin: ids } });
    } else {
      await collection.deleteMany({});
    }

    if (clean.submissions.length) {
      await collection.bulkWrite(
        clean.submissions.map(item => ({
          updateOne: {
            filter: { id: item.id },
            update: { $set: item },
            upsert: true
          }
        })),
        { ordered: false }
      );
    }
    return;
  }

  fs.mkdirSync(path.dirname(REVIEW_SUBMISSIONS_FILE), { recursive: true });
  const temporary = `${REVIEW_SUBMISSIONS_FILE}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(clean, null, 2), "utf8");
  fs.renameSync(temporary, REVIEW_SUBMISSIONS_FILE);
}

function createReviewChallenge(deviceHash) {
  const left = crypto.randomInt(2, 10);
  const right = crypto.randomInt(1, 10);
  const expires = Date.now() + REVIEW_CHALLENGE_TTL_MS;
  const nonce = crypto.randomBytes(8).toString("hex");
  const payload = `${left}:${right}:${expires}:${nonce}:${deviceHash}`;
  const encoded = Buffer.from(payload).toString("base64url");
  const signature = crypto.createHmac("sha256", REVIEW_SECRET).update(encoded).digest("base64url");
  return {
    question: `${left} + ${right}`,
    token: `${encoded}.${signature}`
  };
}

function verifyReviewChallenge(token, answer, deviceHash) {
  const [encoded, signature] = String(token || "").split(".");
  if (!encoded || !signature) return false;

  const expected = crypto.createHmac("sha256", REVIEW_SECRET).update(encoded).digest();
  let supplied;
  try {
    supplied = Buffer.from(signature, "base64url");
  } catch {
    return false;
  }

  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return false;
  }

  let payload;
  try {
    payload = Buffer.from(encoded, "base64url").toString("utf8");
  } catch {
    return false;
  }

  const [left, right, expires, nonce, tokenDeviceHash] = payload.split(":");
  if (!left || !right || !expires || !nonce || tokenDeviceHash !== deviceHash) return false;
  if (Number(expires) < Date.now()) return false;
  return Number(answer) === Number(left) + Number(right);
}

function publicReviewStatus(req, res) {
  const device = getReviewDevice(req);
  const store = readReviewSubmissions();
  const used = store.submissions.filter(item => item.deviceHash === device.deviceHash).length;
  const challenge = createReviewChallenge(device.deviceHash);
  const headers = device.cookieHeader ? { "Set-Cookie": device.cookieHeader } : {};

  send(res, 200, {
    used,
    remaining: Math.max(0, 2 - used),
    secondSubmissionNeedsConfirmation: used === 1,
    limitReached: used >= 2,
    challenge
  }, "application/json; charset=utf-8", headers);
}

function canSubmitReview(deviceHash) {
  const now = Date.now();
  const last = reviewSubmitAttempts.get(deviceHash) || 0;
  if (now - last < 25 * 1000) return false;
  reviewSubmitAttempts.set(deviceHash, now);
  return true;
}

function safeReviewSubmission(item) {
  return {
    id: item.id,
    parentName: item.parentName,
    studentName: item.studentName,
    className: item.className,
    rating: item.rating,
    text: item.text,
    status: item.status,
    createdAt: item.createdAt,
    moderatedAt: item.moderatedAt || "",
    rejectionReason: item.rejectionReason || ""
  };
}


function cloneData(value) {
  return JSON.parse(JSON.stringify(value));
}

function readLocalSiteData() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return {};
  }
}

function readLocalReviewSubmissions() {
  try {
    const raw = JSON.parse(fs.readFileSync(REVIEW_SUBMISSIONS_FILE, "utf8"));
    return {
      submissions: Array.isArray(raw.submissions) ? raw.submissions : []
    };
  } catch {
    return { submissions: [] };
  }
}

async function initializeDataStore() {
  siteDataCache = sanitizeSiteData(readLocalSiteData());
  reviewSubmissionsCache = readLocalReviewSubmissions();

  if (!DATABASE_URI) {
    console.log("Remote data store is not configured; local files are being used.");
    return;
  }

  let MongoClient;
  try {
    ({ MongoClient } = require("mongodb"));
  } catch {
    throw new Error("Database driver is missing. Run npm install before starting the server.");
  }

  databaseClient = new MongoClient(DATABASE_URI, {
    serverSelectionTimeoutMS: 12000,
    connectTimeoutMS: 12000,
    maxPoolSize: 10
  });

  await databaseClient.connect();
  database = databaseClient.db(DATABASE_NAME);

  const siteCollection = database.collection("site_settings");
  const reviewCollection = database.collection("review_submissions");

  await reviewCollection.createIndex(
    { normalizedStudentName: 1 },
    { unique: true, sparse: true, name: "unique_student_review" }
  );
  await reviewCollection.createIndex(
    { deviceHash: 1 },
    { name: "review_device_lookup" }
  );
  await reviewCollection.createIndex(
    { createdAt: -1 },
    { name: "review_created_at" }
  );

  const remoteSite = await siteCollection.findOne({ _id: "main" });

  if (remoteSite && remoteSite.payload) {
    siteDataCache = sanitizeSiteData(remoteSite.payload);
  } else {
    await siteCollection.replaceOne(
      { _id: "main" },
      { _id: "main", payload: siteDataCache, updatedAt: new Date() },
      { upsert: true }
    );
  }

  const remoteReviews = await reviewCollection.find({}).toArray();

  if (remoteReviews.length) {
    reviewSubmissionsCache = {
      submissions: remoteReviews.map(({ _id, ...item }) => item)
    };
  } else if (reviewSubmissionsCache.submissions.length) {
    await reviewCollection.insertMany(reviewSubmissionsCache.submissions);
  }

  console.log("Remote data store connected.");
}

function sanitizeSiteData(raw) {
  const general = raw && typeof raw.general === "object" ? raw.general : {};
  const fees = raw && typeof raw.fees === "object" ? raw.fees : {};
  const rawBatches = raw && typeof raw.batches === "object" ? raw.batches : {};
  const batchDefaults = {
    "8": { start: "14:00", end: "15:00", admissionOpen: true },
    "9": { start: "15:00", end: "16:00", admissionOpen: true },
    "10": { start: "16:00", end: "17:00", admissionOpen: true },
    "11": { start: "17:00", end: "18:00", admissionOpen: true }
  };
  const validTime = value => /^\d{2}:\d{2}$/.test(String(value || ""));
  const batches = Object.fromEntries(Object.keys(batchDefaults).map(className => {
    const source = rawBatches[className] && typeof rawBatches[className] === "object" ? rawBatches[className] : {};
    return [className, {
      start: validTime(source.start) ? source.start : batchDefaults[className].start,
      end: validTime(source.end) ? source.end : batchDefaults[className].end,
      admissionOpen: source.admissionOpen === undefined ? batchDefaults[className].admissionOpen : Boolean(source.admissionOpen)
    }];
  }));
  const allStarts = Object.values(batches).map(batch => batch.start).sort();
  const allEnds = Object.values(batches).map(batch => batch.end).sort();

  const notices = Array.isArray(raw && raw.notices) ? raw.notices.slice(0, 20).map(item => ({
    title: sanitizeText(item && item.title, 120),
    text: sanitizeText(item && item.text, 350)
  })) : [];

  const reviews = Array.isArray(raw && raw.reviews) ? raw.reviews.slice(0, 50).map(item => ({
    id: sanitizeText(item && item.id, 80),
    name: sanitizeText(item && item.name, 90),
    studentName: sanitizeText(item && item.studentName, 90),
    relation: sanitizeText(item && item.relation, 120),
    className: sanitizeText(item && item.className, 50),
    rating: Math.min(5, Math.max(1, Number(item && item.rating) || 5)),
    text: sanitizeText(item && item.text, 700),
    verified: item && item.verified !== false,
    submittedAt: sanitizeText(item && item.submittedAt, 40)
  })) : [];

  const boardResults = Array.isArray(raw && raw.boardResults) ? raw.boardResults.slice(0, 50).map(item => ({
    studentName: sanitizeText(item && item.studentName, 90),
    className: sanitizeText(item && item.className, 50),
    year: sanitizeText(item && item.year, 10),
    percentage: sanitizeText(item && item.percentage, 20),
    badge: sanitizeText(item && item.badge, 50),
    photoUrl: sanitizeText(item && item.photoUrl, 500),
    note: sanitizeText(item && item.note, 500),
    subjectsText: sanitizeText(item && item.subjectsText, 1500),
    subjects: Array.isArray(item && item.subjects) ? item.subjects.slice(0, 20).map(subject => ({
      name: sanitizeText(subject && subject.name, 80),
      marks: sanitizeText(subject && subject.marks, 40)
    })) : []
  })) : [];

  const classTests = Array.isArray(raw && raw.classTests) ? raw.classTests.slice(0, 100).map(item => ({
    testName: sanitizeText(item && item.testName, 100),
    studentName: sanitizeText(item && item.studentName, 90),
    className: sanitizeText(item && item.className, 50),
    subject: sanitizeText(item && item.subject, 80),
    date: sanitizeText(item && item.date, 20),
    score: sanitizeText(item && item.score, 20),
    maxMarks: sanitizeText(item && item.maxMarks, 20),
    badge: sanitizeText(item && item.badge, 60)
  })) : [];

  return {
    updatedAt: new Date().toISOString(),
    general: {
      instituteName: sanitizeText(general.instituteName || "Bhagyashree Foundation Classes", 120),
      tagline: sanitizeText(general.tagline || "Shaping Brighter Futures", 120),
      mentorName: sanitizeText(general.mentorName || "Rahul Sir", 80),
      phone: sanitizeText(general.phone, 20).replace(/\D/g, ""),
      whatsapp: sanitizeText(general.whatsapp, 20).replace(/\D/g, ""),
      address: sanitizeText(general.address, 350),
      batchStart: allStarts[0] || "14:00",
      batchEnd: allEnds[allEnds.length - 1] || "18:00",
      admissionOpen: Object.values(batches).some(batch => batch.admissionOpen)
    },
    batches,
    fees: {
      "8": sanitizeText(fees["8"] || "Fee coming soon", 80),
      "9": sanitizeText(fees["9"] || "Fee coming soon", 80),
      "10": sanitizeText(fees["10"] || "Fee coming soon", 80),
      "11": sanitizeText(fees["11"] || "Fee coming soon", 80)
    },
    notices,
    reviews,
    boardResults,
    classTests
  };
}

function readSiteData() {
  if (!siteDataCache) siteDataCache = sanitizeSiteData(readLocalSiteData());
  return cloneData(siteDataCache);
}

async function writeSiteData(data) {
  const clean = sanitizeSiteData(data);
  siteDataCache = cloneData(clean);

  if (database) {
    await database.collection("site_settings").replaceOne(
      { _id: "main" },
      { _id: "main", payload: siteDataCache, updatedAt: new Date() },
      { upsert: true }
    );
    return;
  }

  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const temporary = `${DATA_FILE}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(siteDataCache, null, 2), "utf8");
  fs.renameSync(temporary, DATA_FILE);
}

function serveStatic(req, res, pathname) {
  const blocked = ["/server.js", "/package.json", "/README.txt", "/start-windows.bat", "/start-mac-linux.sh"];
  if (blocked.includes(pathname) || pathname.startsWith("/data/") || pathname.includes("_backup_") || pathname.includes("index-before-") || pathname.includes("index-before-admin")) {
    send(res, 404, { error: "Not found" });
    return;
  }
  let requested = pathname;
  if (requested === "/") requested = "/index.html";
  if (requested === "/admin") requested = "/admin.html";

  const normalized = path.normalize(decodeURIComponent(requested)).replace(/^([.][.][/\\])+/, "");
  const filePath = path.join(ROOT, normalized);
  if (!filePath.startsWith(ROOT)) {
    send(res, 403, { error: "Forbidden" });
    return;
  }

  fs.stat(filePath, (error, stat) => {
    if (error || !stat.isFile()) {
      send(res, 404, { error: "Not found" });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "SAMEORIGIN",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Content-Security-Policy": "default-src 'self' data: https:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'self'"
    };
    if (ext === ".html" || path.basename(filePath) === "sw.js" || ext === ".webmanifest") headers["Cache-Control"] = "no-cache";
    else headers["Cache-Control"] = "public, max-age=3600";
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  try {
    if (pathname === "/api/site-data" && req.method === "GET") {
      send(res, 200, readSiteData());
      return;
    }


    if (pathname === "/api/review-status" && req.method === "GET") {
      publicReviewStatus(req, res);
      return;
    }

    if (pathname === "/api/reviews/submit" && req.method === "POST") {
      const device = getReviewDevice(req);
      const headers = device.cookieHeader ? { "Set-Cookie": device.cookieHeader } : {};
      const body = await readJsonBody(req, 30 * 1024);

      const parentName = sanitizeText(body.parentName, 60).trim().replace(/\s+/g, " ");
      const studentName = sanitizeText(body.studentName, 60).trim().replace(/\s+/g, " ");
      const className = sanitizeText(body.className, 2);
      const text = sanitizeText(body.text, 700).trim().replace(/\s+/g, " ");
      const rating = Number(body.rating);
      const honeypot = sanitizeText(body.website, 120).trim();

      if (honeypot) {
        send(res, 400, { error: "Submission could not be verified." }, "application/json; charset=utf-8", headers);
        return;
      }

      if (!canSubmitReview(device.deviceHash)) {
        send(res, 429, { error: "Please wait a few seconds before submitting again." }, "application/json; charset=utf-8", headers);
        return;
      }

      if (parentName.length < 2 || studentName.length < 2) {
        send(res, 400, { error: "Enter valid parent and student names." }, "application/json; charset=utf-8", headers);
        return;
      }

      if (!["8", "9", "10", "11"].includes(className)) {
        send(res, 400, { error: "Select a valid class." }, "application/json; charset=utf-8", headers);
        return;
      }

      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        send(res, 400, { error: "Select a star rating from 1 to 5." }, "application/json; charset=utf-8", headers);
        return;
      }

      if (text.length < 20) {
        send(res, 400, { error: "Write at least 20 characters in the review." }, "application/json; charset=utf-8", headers);
        return;
      }

      if (body.confirmGenuine !== true) {
        send(res, 400, { error: "Please confirm that this is a genuine parent review." }, "application/json; charset=utf-8", headers);
        return;
      }

      if (!verifyReviewChallenge(body.challengeToken, body.challengeAnswer, device.deviceHash)) {
        send(res, 400, { error: "Human-check answer is incorrect or expired. Please try again.", code: "CHALLENGE_FAILED" }, "application/json; charset=utf-8", headers);
        return;
      }

      const store = readReviewSubmissions();
      const deviceSubmissions = store.submissions.filter(item => item.deviceHash === device.deviceHash);

      if (deviceSubmissions.length >= 2) {
        send(res, 429, { error: "This phone or computer has already used both review submissions.", code: "DEVICE_LIMIT" }, "application/json; charset=utf-8", headers);
        return;
      }

      if (deviceSubmissions.length === 1 && body.confirmSecond !== true) {
        send(res, 409, {
          error: "This is the second and final review allowed from this device. Confirmation is required.",
          code: "SECOND_CONFIRMATION_REQUIRED"
        }, "application/json; charset=utf-8", headers);
        return;
      }

      const normalizedStudentName = normalizePersonName(studentName);
      const siteData = readSiteData();
      const duplicatePending = store.submissions.some(item => item.normalizedStudentName === normalizedStudentName);
      const duplicatePublished = Array.isArray(siteData.reviews) && siteData.reviews.some(item => {
        const publishedStudent = item.studentName || String(item.relation || "").replace(/^Parent of\s+/i, "");
        return normalizePersonName(publishedStudent) === normalizedStudentName;
      });

      if (duplicatePending || duplicatePublished) {
        send(res, 409, {
          error: "A review for this student name has already been submitted.",
          code: "DUPLICATE_STUDENT"
        }, "application/json; charset=utf-8", headers);
        return;
      }

      const ipHash = hashValue(clientKey(req));
      const submission = {
        id: crypto.randomUUID(),
        parentName,
        studentName,
        normalizedStudentName,
        className,
        rating,
        text,
        deviceHash: device.deviceHash,
        ipHash,
        status: "pending",
        createdAt: new Date().toISOString(),
        moderatedAt: "",
        rejectionReason: ""
      };

      store.submissions.push(submission);
      await writeReviewSubmissions(store);

      send(res, 201, {
        success: true,
        message: "Review submitted for verification. It will appear after admin approval.",
        used: deviceSubmissions.length + 1,
        remaining: Math.max(0, 1 - deviceSubmissions.length),
        submissionId: submission.id
      }, "application/json; charset=utf-8", headers);
      return;
    }

    if (pathname === "/api/login" && req.method === "POST") {
      if (!canAttemptLogin(req)) {
        send(res, 429, { error: "Too many login attempts. Try again later." });
        return;
      }
      const body = await readJsonBody(req, 10 * 1024);
      if (!verifyPassword(body.password)) {
        send(res, 401, { error: "Wrong password" });
        return;
      }
      clearLoginAttempts(req);
      send(res, 200, { token: createSession(), expiresInHours: 12 });
      return;
    }

    if (pathname === "/api/site-data" && req.method === "PUT") {
      if (!isAuthorized(req)) {
        send(res, 401, { error: "Admin session expired. Please login again." });
        return;
      }
      const body = await readJsonBody(req);
      const clean = sanitizeSiteData(body);
      await writeSiteData(clean);
      send(res, 200, clean);
      return;
    }


    if (pathname === "/api/review-submissions" && req.method === "GET") {
      if (!isAuthorized(req)) {
        send(res, 401, { error: "Admin session expired. Please login again." });
        return;
      }

      const store = readReviewSubmissions();
      send(res, 200, {
        submissions: store.submissions
          .map(safeReviewSubmission)
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      });
      return;
    }

    const reviewModerationMatch = pathname.match(/^\/api\/review-submissions\/([a-f0-9-]+)\/(approve|reject|delete)$/i);
    if (reviewModerationMatch && req.method === "POST") {
      if (!isAuthorized(req)) {
        send(res, 401, { error: "Admin session expired. Please login again." });
        return;
      }

      const [, submissionId, action] = reviewModerationMatch;
      const store = readReviewSubmissions();
      const submission = store.submissions.find(item => item.id === submissionId);

      if (!submission) {
        send(res, 404, { error: "Review submission was not found." });
        return;
      }

      if (action === "delete") {
        store.submissions = store.submissions.filter(item => item.id !== submissionId);
        await writeReviewSubmissions(store);
        send(res, 200, { success: true });
        return;
      }

      if (submission.status !== "pending") {
        send(res, 409, { error: "This review has already been moderated." });
        return;
      }

      if (action === "reject") {
        const body = await readJsonBody(req, 10 * 1024);
        submission.status = "rejected";
        submission.rejectionReason = sanitizeText(body.reason, 180).trim();
        submission.moderatedAt = new Date().toISOString();
        await writeReviewSubmissions(store);
        send(res, 200, { success: true, submission: safeReviewSubmission(submission) });
        return;
      }

      const siteData = readSiteData();
      const duplicatePublished = Array.isArray(siteData.reviews) && siteData.reviews.some(item => {
        const publishedStudent = item.studentName || String(item.relation || "").replace(/^Parent of\s+/i, "");
        return normalizePersonName(publishedStudent) === submission.normalizedStudentName;
      });

      if (duplicatePublished) {
        send(res, 409, { error: "A published review already exists for this student." });
        return;
      }

      siteData.reviews = Array.isArray(siteData.reviews) ? siteData.reviews : [];
      siteData.reviews.unshift({
        id: submission.id,
        name: submission.parentName,
        studentName: submission.studentName,
        relation: `Parent of ${submission.studentName}`,
        className: `Class ${submission.className}th`,
        rating: submission.rating,
        text: submission.text,
        verified: true,
        submittedAt: submission.createdAt
      });

      const cleanSiteData = sanitizeSiteData(siteData);
      await writeSiteData(cleanSiteData);

      submission.status = "approved";
      submission.moderatedAt = new Date().toISOString();
      await writeReviewSubmissions(store);

      send(res, 200, {
        success: true,
        submission: safeReviewSubmission(submission),
        siteData: cleanSiteData
      });
      return;
    }

    if (pathname.startsWith("/api/")) {
      send(res, 404, { error: "API route not found" });
      return;
    }

    serveStatic(req, res, pathname);
  } catch (error) {
    console.error(error);
    send(res, 500, { error: error.message || "Server error" });
  }
});

setInterval(() => {
  const now = Date.now();
  for (const [token, expiry] of sessions) if (expiry < now) sessions.delete(token);
}, 10 * 60 * 1000).unref();

async function startServer() {
  await initializeDataStore();

  server.listen(PORT, HOST, () => {
    console.log(`Bhagyashree Foundation Classes running at http://localhost:${PORT}`);
    console.log(`Admin panel: http://localhost:${PORT}/admin`);
  });
}

async function closeServer() {
  try {
    if (databaseClient) await databaseClient.close();
  } finally {
    process.exit(0);
  }
}

process.on("SIGTERM", closeServer);
process.on("SIGINT", closeServer);

startServer().catch(error => {
  console.error("Server startup failed:", error.message);
  process.exit(1);
});
