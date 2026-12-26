import "dotenv/config";
import dns from "node:dns";
dns.setServers(["8.8.8.8", "1.1.1.1"]);

import express from "express";
import cors from "cors";
import path from "path";
import helmet from "helmet";
import jwt from "jsonwebtoken";
import { fileURLToPath } from "url";
import { connectDB } from "./config/db.js";
import userRouter from "./routes/userRoutes.js";
import adminAuthRouter from "./routes/adminAuthRoutes.js";
import motorcycleRouter from "./routes/motorcycleRoutes.js";
import motorcycleBookingRouter from "./routes/motorcycleBookingRoutes.js";
import motorcyclePaymentRouter from "./routes/motorcyclePaymentRoutes.js";
import systemLogRouter from "./routes/systemLogRoutes.js";
import trackingRouter from "./routes/trackingRoutes.js";
import reviewRouter from "./routes/reviewRoutes.js";
import discountRoutes from "./routes/discountRoutes.js";
import { startMaintenanceScheduler } from "./utils/maintenanceScheduler.js";
import contactMessageRouter from "./routes/contactMessageRoutes.js";
import settingsRouter from "./routes/settingsRoutes.js";
import chatbotRoutes from "./routes/chatbotRoutes.js";
import favoriteRoutes from "./routes/favoriteRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";

// NEW: Import http and socket.io for real-time live chat
import http from "http";
import { Server } from "socket.io";

// Never run on a missing or fallback login secret
if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET is not set");
}

const app = express();
const PORT = process.env.PORT || 5001;

const sanitizeAllowedOriginEntry = (value) =>
  String(value || "")
    .trim()
    .replace(/^['\"]+|['\"]+$/g, "")
    .replace(/\/+$/, "");

// Production origins come from FRONTEND_URL (comma-separated, exact URLs).
const defaultAllowedOrigins =
  process.env.NODE_ENV === "production"
    ? []
    : ["http://localhost:3000", "http://localhost:3001"];

const configuredAllowedOrigins = (process.env.FRONTEND_URL || "")
  .split(",")
  .map(sanitizeAllowedOriginEntry)
  .filter(Boolean);

const extraAllowedOrigins = (process.env.FRONTEND_URL_FALLBACK || "")
  .split(",")
  .map(sanitizeAllowedOriginEntry)
  .filter(Boolean);

const rawAllowedOrigins = Array.from(
  new Set([
    ...configuredAllowedOrigins,
    ...extraAllowedOrigins,
    ...defaultAllowedOrigins,
  ]),
);

const normalizeOrigin = (value) => {
  if (!value) return "";
  const sanitizedValue = sanitizeAllowedOriginEntry(value);
  try {
    return new URL(sanitizedValue).origin.toLowerCase();
  } catch {
    return String(sanitizedValue).trim().toLowerCase().replace(/\/+$/, "");
  }
};

const exactAllowedOrigins = rawAllowedOrigins
  .filter((origin) => !origin.includes("*"))
  .map(normalizeOrigin);

// Requests without an Origin header (mobile apps, health checks) are allowed.
const isOriginAllowed = (origin) =>
  !origin || exactAllowedOrigins.includes(normalizeOrigin(origin));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

connectDB();
startMaintenanceScheduler();

// MIDDLEWARES
const corsOptions = {
  origin(origin, callback) {
    if (isOriginAllowed(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error("Not allowed by CORS"));
  },
  credentials: true,
};

app.use(cors(corsOptions));
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        fontSrc: ["'self'", "https:", "data:"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        imgSrc: ["'self'", "data:", "https:"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "https:", "'unsafe-inline'"],
        upgradeInsecureRequests: [],
      },
    },
  }),
);
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

app.use(
  "/uploads",
  (req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    next();
  },
  express.static(path.join(__dirname, "uploads")),
);

// ROUTES
app.use("/api/auth", userRouter);
app.use("/api/admin", adminAuthRouter);
app.use("/api/motorcycles", motorcycleRouter);
app.use("/api/motorcycle-bookings", motorcycleBookingRouter);
app.use("/api/motorcycle-payments", motorcyclePaymentRouter);
app.use("/api/system-logs", systemLogRouter);
app.use("/api/tracking", trackingRouter);
app.use("/api/reviews", reviewRouter);
app.use("/api/discounts", discountRoutes);
app.use("/api/contact-messages", contactMessageRouter);
app.use("/api/settings", settingsRouter);
app.use("/api/chatbot", chatbotRoutes);
app.use("/api/favorites", favoriteRoutes);
app.use("/api/notifications", notificationRoutes);

app.get("/api/ping", (req, res) =>
  res.json({
    ok: true,
    time: Date.now(),
  }),
);

app.get("/", (req, res) => {
  res.send("MOTORCYCLE RENTAL API WORKING");
});

// ==========================================
// NEW: WEBSOCKET CONFIGURATION FOR LIVE CHAT
// ==========================================

const server = http.createServer(app);
const io = new Server(server, { cors: corsOptions });

let currentAdminStatus = "Active";
const chatSessions = {}; // Memory storage for chats

const verifyToken = (token, secret) => {
  try {
    return token && secret ? jwt.verify(token, secret) : null;
  } catch {
    return null;
  }
};

// Identify each socket from its token. The client never chooses another
// user's chat ID; guests use a random ID that only their browser knows.
io.use((socket, next) => {
  const { token, guestId } = socket.handshake.auth || {};
  const admin = verifyToken(
    token,
    process.env.ADMIN_JWT_SECRET || process.env.JWT_SECRET,
  );

  if (admin?.role === "admin") {
    socket.data.isAdmin = true;
  } else {
    const user = verifyToken(token, process.env.JWT_SECRET);
    if (user?.id) {
      socket.data.chatId = String(user.id);
    } else if (/^guest_[0-9a-f-]{36}$/.test(guestId || "")) {
      socket.data.chatId = guestId;
    }
  }
  next();
});

io.on("connection", (socket) => {
  const { isAdmin, chatId } = socket.data;

  socket.emit("admin_status_update", currentAdminStatus);
  socket.on("get_admin_status", () => {
    socket.emit("sync_admin_status", currentAdminStatus);
  });

  if (isAdmin) {
    socket.join("admins");

    socket.on("set_admin_status", (status) => {
      if (!["Active", "Away", "Busy"].includes(status)) return;
      currentAdminStatus = status;
      io.emit("admin_status_update", status);
    });

    socket.on("get_admin_chats", () => {
      socket.emit("sync_admin_chats", chatSessions);
    });

    socket.on("send_admin_message", (msg) => {
      const session = chatSessions[msg?.chatId];
      if (!session) return;
      const message = { ...msg, sender: "admin" };
      session.messages.push(message);
      io.to(`chat:${msg.chatId}`).emit("receive_message", message);
      socket.to("admins").emit("receive_message", message);
    });

    socket.on("update_message_status", (data) => {
      for (const [id, session] of Object.entries(chatSessions)) {
        const message = session.messages.find((m) => m.id === data?.messageId);
        if (!message) continue;
        message.status = data.status;
        io.to(`chat:${id}`).to("admins").emit("message_status_update", data);
      }
    });
    return;
  }

  if (!chatId) return;
  socket.join(`chat:${chatId}`);
  if (chatSessions[chatId]) {
    socket.emit("sync_user_history", chatSessions[chatId].messages);
  }

  socket.on("send_message", (msg) => {
    const text = String(msg?.text || "").trim().slice(0, 2000);
    if (!text) return;
    const message = { ...msg, text, chatId, sender: "user" };
    chatSessions[chatId] ??= { name: msg.name, messages: [] };
    chatSessions[chatId].messages.push(message);
    io.to("admins").emit("receive_user_message", message);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});
