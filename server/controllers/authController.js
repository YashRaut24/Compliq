const { z, ZodError } = require("zod");
const User = require("../models/User");
const {
  hashPassword,
  verifyPassword,
  signAuthToken,
  serializeUser,
} = require("../services/auth");

const RegisterSchema = z.strictObject({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z
    .string()
    .trim()
    .email("Valid email is required")
    .max(254)
    .transform((value) => value.toLowerCase()),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
});

const LoginSchema = z.strictObject({
  email: z
    .string()
    .trim()
    .email("Valid email is required")
    .max(254)
    .transform((value) => value.toLowerCase()),
  password: z.string().min(1, "Password is required").max(128),
});

exports.register = async (req, res) => {
  let input;
  try {
    input = RegisterSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid registration details",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const existing = await User.exists({ email: input.email });
    if (existing) {
      return res
        .status(409)
        .json({ message: "An account with this email already exists" });
    }

    const passwordHash = await hashPassword(input.password);
    const user = await User.create({
      name: input.name,
      email: input.email,
      passwordHash,
      role: "owner",
    });

    const token = signAuthToken(user);
    return res.status(201).json({
      token,
      user: serializeUser(user),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res
        .status(409)
        .json({ message: "An account with this email already exists" });
    }

    console.error("Failed to register user:", error);
    return res.status(500).json({ message: "Failed to register account" });
  }
};

exports.login = async (req, res) => {
  let input;
  try {
    input = LoginSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid login credentials",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const user = await User.findOne({ email: input.email }).select(
      "+passwordHash"
    );

    if (!user) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    const token = signAuthToken(user);
    return res.status(200).json({
      token,
      user: serializeUser(user),
    });
  } catch (error) {
    console.error("Failed to log in user:", error);
    return res.status(500).json({ message: "Failed to sign in" });
  }
};

exports.me = (req, res) => {
  return res.status(200).json({ user: req.user });
};
