const mongoose = require("mongoose");
const User = require("../models/User");
const { verifyAuthToken, serializeUser } = require("../services/auth");

async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Authentication required" });
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    return res.status(401).json({ message: "Authentication required" });
  }

  let payload;
  try {
    payload = verifyAuthToken(token);
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  const userId = payload?.sub;
  if (typeof userId !== "string" || !mongoose.isValidObjectId(userId)) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  try {
    const user = await User.findById(userId)
      .select("_id name email role")
      .lean();

    if (!user) {
      return res.status(401).json({ message: "Invalid or expired token" });
    }

    req.user = serializeUser(user);
    return next();
  } catch (error) {
    console.error("Failed to verify authenticated user:", error);
    return res.status(500).json({ message: "Authentication check failed" });
  }
}

module.exports = { requireAuth };
