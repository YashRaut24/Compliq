const { z, ZodError } = require("zod");
const User = require("../models/User");
const RefreshSession = require("../models/RefreshSession");
const {
  REFRESH_COOKIE_NAME,
  EMAIL_VERIFICATION_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  getRefreshTokenTtlMs,
  parseCookies,
  setAuthCookies,
  clearAuthCookies,
  hashPassword,
  verifyPassword,
  generateOpaqueToken,
  hashToken,
  signAuthToken,
  serializeUser,
} = require("../services/auth");
const {
  sendVerificationEmail,
  sendPasswordResetEmail,
} = require("../services/authMailer");
const { logger } = require("../services/logger");
const { captureException } = require("../services/sentry");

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

const ForgotPasswordSchema = z.strictObject({
  email: z
    .string()
    .trim()
    .email("Valid email is required")
    .max(254)
    .transform((value) => value.toLowerCase()),
});

const TokenSchema = z.strictObject({
  token: z.string().trim().min(16, "Invalid or missing token").max(256),
});

const ResetPasswordSchema = z.strictObject({
  token: z.string().trim().min(16, "Invalid or missing token").max(256),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
});

const UpdateProfileSchema = z.strictObject({
  name: z.string().trim().min(1, "Name is required").max(120),
});

const ChangePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1, "Current password is required").max(128),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters")
    .max(128, "New password must be at most 128 characters"),
});

const FORGOT_PASSWORD_RESPONSE =
  "If an account exists for that email, a password reset link has been sent.";

function getUserAgent(req) {
  const ua = req.headers["user-agent"];
  return typeof ua === "string" ? ua.slice(0, 300) : "";
}

async function createSessionAndSetCookies(req, res, user) {
  const refreshToken = generateOpaqueToken();
  const tokenHash = hashToken(refreshToken);
  const expiresAt = new Date(Date.now() + getRefreshTokenTtlMs());

  await RefreshSession.create({
    user: user._id || user.id,
    tokenHash,
    userAgent: getUserAgent(req),
    expiresAt,
  });

  const accessToken = signAuthToken(user);
  setAuthCookies(res, { accessToken, refreshToken });
}

async function revokeAllUserSessions(userId) {
  const now = new Date();
  await Promise.all([
    RefreshSession.updateMany(
      { user: userId, revokedAt: null },
      { $set: { revokedAt: now } }
    ),
    User.findByIdAndUpdate(userId, { $inc: { tokenVersion: 1 } }),
  ]);
}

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
    const verificationToken = generateOpaqueToken();
    const user = await User.create({
      name: input.name,
      email: input.email,
      passwordHash,
      role: "owner",
      emailVerified: false,
      emailVerificationTokenHash: hashToken(verificationToken),
      emailVerificationExpiresAt: new Date(
        Date.now() + EMAIL_VERIFICATION_TTL_MS
      ),
    });

    await createSessionAndSetCookies(req, res, user);

    try {
      await sendVerificationEmail({
        to: user.email,
        name: user.name,
        token: verificationToken,
      });
    } catch (mailError) {
      logger.error({ err: mailError }, "auth.verification_email_failed");
      captureException(mailError, { tags: { area: "auth-mail" } });
    }

    return res.status(201).json({
      user: serializeUser(user),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res
        .status(409)
        .json({ message: "An account with this email already exists" });
    }

    logger.error({ err: error }, "auth.register_failed");
    captureException(error, { tags: { area: "auth" } });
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

    await createSessionAndSetCookies(req, res, user);

    return res.status(200).json({
      user: serializeUser(user),
    });
  } catch (error) {
    logger.error({ err: error }, "auth.login_failed");
    captureException(error, { tags: { area: "auth" } });
    return res.status(500).json({ message: "Failed to sign in" });
  }
};

exports.refresh = async (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const rawRefreshToken = cookies[REFRESH_COOKIE_NAME];

  if (!rawRefreshToken) {
    clearAuthCookies(res);
    return res.status(401).json({ message: "Session expired. Please sign in again." });
  }

  const tokenHash = hashToken(rawRefreshToken);

  try {
    const session = await RefreshSession.findOne({ tokenHash }).lean();

    if (!session || new Date(session.expiresAt).getTime() <= Date.now()) {
      clearAuthCookies(res);
      return res.status(401).json({ message: "Session expired. Please sign in again." });
    }

    // Reuse detection: an already-revoked token being replayed indicates possible theft.
    if (session.revokedAt) {
      await revokeAllUserSessions(session.user);
      clearAuthCookies(res);
      return res.status(401).json({ message: "Session revoked. Please sign in again." });
    }

    const user = await User.findById(session.user)
      .select("_id name email role emailVerified tokenVersion")
      .lean();

    if (!user) {
      await RefreshSession.updateOne(
        { _id: session._id },
        { $set: { revokedAt: new Date() } }
      );
      clearAuthCookies(res);
      return res.status(401).json({ message: "Session expired. Please sign in again." });
    }

    const nextRefreshToken = generateOpaqueToken();
    const nextTokenHash = hashToken(nextRefreshToken);
    const now = new Date();

    const rotated = await RefreshSession.findOneAndUpdate(
      { _id: session._id, revokedAt: null },
      { $set: { revokedAt: now, replacedByTokenHash: nextTokenHash } },
      { new: true }
    ).lean();

    if (!rotated) {
      await revokeAllUserSessions(session.user);
      clearAuthCookies(res);
      return res.status(401).json({ message: "Session revoked. Please sign in again." });
    }

    await RefreshSession.create({
      user: user._id,
      tokenHash: nextTokenHash,
      userAgent: getUserAgent(req),
      expiresAt: new Date(Date.now() + getRefreshTokenTtlMs()),
    });

    const accessToken = signAuthToken(user);
    setAuthCookies(res, { accessToken, refreshToken: nextRefreshToken });

    return res.status(200).json({ user: serializeUser(user) });
  } catch (error) {
    logger.error({ err: error }, "auth.refresh_failed");
    captureException(error, { tags: { area: "auth" } });
    return res.status(500).json({ message: "Failed to refresh session" });
  }
};

exports.logout = async (req, res) => {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const rawRefreshToken = cookies[REFRESH_COOKIE_NAME];
    if (rawRefreshToken) {
      await RefreshSession.updateOne(
        { tokenHash: hashToken(rawRefreshToken), revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
    }
  } catch (error) {
    logger.error({ err: error }, "auth.logout_revoke_failed");
  }

  clearAuthCookies(res);
  return res.status(200).json({ message: "Signed out" });
};

exports.logoutAll = async (req, res) => {
  try {
    await revokeAllUserSessions(req.user.id);
    clearAuthCookies(res);
    return res.status(200).json({ message: "Signed out from all devices" });
  } catch (error) {
    logger.error({ err: error }, "auth.logout_all_failed");
    captureException(error, { tags: { area: "auth" } });
    return res.status(500).json({ message: "Failed to sign out from all devices" });
  }
};

exports.me = (req, res) => {
  return res.status(200).json({ user: req.user });
};

exports.updateProfile = async (req, res) => {
  let input;
  try {
    input = UpdateProfileSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid profile details",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { $set: { name: input.name } },
      { new: true, runValidators: true }
    ).lean();

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    return res.status(200).json({
      message: "Profile updated.",
      user: serializeUser(user),
    });
  } catch (error) {
    logger.error({ err: error }, "auth.profile_update_failed");
    captureException(error, { tags: { area: "auth" } });
    return res.status(500).json({ message: "Failed to update profile" });
  }
};

exports.changePassword = async (req, res) => {
  let input;
  try {
    input = ChangePasswordSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid password details",
        errors: error.issues,
      });
    }
    throw error;
  }

  if (input.currentPassword === input.newPassword) {
    return res.status(400).json({
      message: "New password must be different from your current password",
    });
  }

  try {
    const user = await User.findById(req.user.id).select("+passwordHash").lean();
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const valid = await verifyPassword(input.currentPassword, user.passwordHash);
    if (!valid) {
      return res.status(401).json({ message: "Current password is incorrect" });
    }

    const passwordHash = await hashPassword(input.newPassword);
    const updated = await User.findByIdAndUpdate(
      user._id,
      {
        $set: { passwordHash },
        $inc: { tokenVersion: 1 },
      },
      { new: true }
    ).lean();

    await RefreshSession.updateMany(
      { user: user._id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );

    await createSessionAndSetCookies(req, res, updated || user);

    return res.status(200).json({
      message: "Password changed. Other devices have been signed out.",
      user: serializeUser(updated || user),
    });
  } catch (error) {
    logger.error({ err: error }, "auth.change_password_failed");
    captureException(error, { tags: { area: "auth" } });
    return res.status(500).json({ message: "Failed to change password" });
  }
};

exports.verifyEmail = async (req, res) => {
  let input;
  try {
    input = TokenSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: "Invalid or missing verification token",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const tokenHash = hashToken(input.token);
    const user = await User.findOneAndUpdate(
      {
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpiresAt: { $gt: new Date() },
      },
      {
        $set: {
          emailVerified: true,
          emailVerifiedAt: new Date(),
          emailVerificationTokenHash: null,
          emailVerificationExpiresAt: null,
        },
      },
      { new: true }
    ).lean();

    if (!user) {
      return res.status(400).json({
        message: "This verification link is invalid or has expired.",
      });
    }

    return res.status(200).json({
      message: "Email verified successfully.",
      user: serializeUser(user),
    });
  } catch (error) {
    logger.error({ err: error }, "auth.verify_email_failed");
    captureException(error, { tags: { area: "auth" } });
    return res.status(500).json({ message: "Failed to verify email" });
  }
};

exports.resendVerification = async (req, res) => {
  if (req.user.emailVerified) {
    return res.status(200).json({ message: "Your email is already verified." });
  }

  try {
    const verificationToken = generateOpaqueToken();
    await User.findByIdAndUpdate(req.user.id, {
      $set: {
        emailVerificationTokenHash: hashToken(verificationToken),
        emailVerificationExpiresAt: new Date(
          Date.now() + EMAIL_VERIFICATION_TTL_MS
        ),
      },
    });

    await sendVerificationEmail({
      to: req.user.email,
      name: req.user.name,
      token: verificationToken,
    });

    return res.status(200).json({
      message: "Verification email sent. Please check your inbox.",
    });
  } catch (error) {
    logger.error({ err: error }, "auth.resend_verification_failed");
    captureException(error, { tags: { area: "auth" } });
    return res.status(500).json({ message: "Failed to send verification email" });
  }
};

exports.forgotPassword = async (req, res) => {
  let input;
  try {
    input = ForgotPasswordSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Valid email is required",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const user = await User.findOne({ email: input.email })
      .select("_id name email")
      .lean();

    if (user) {
      const resetToken = generateOpaqueToken();
      await User.findByIdAndUpdate(user._id, {
        $set: {
          passwordResetTokenHash: hashToken(resetToken),
          passwordResetExpiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
        },
      });

      try {
        await sendPasswordResetEmail({
          to: user.email,
          name: user.name,
          token: resetToken,
        });
      } catch (mailError) {
        logger.error({ err: mailError }, "auth.reset_email_failed");
        captureException(mailError, { tags: { area: "auth-mail" } });
      }
    }

    return res.status(200).json({ message: FORGOT_PASSWORD_RESPONSE });
  } catch (error) {
    logger.error({ err: error }, "auth.forgot_password_failed");
    captureException(error, { tags: { area: "auth" } });
    return res.status(500).json({ message: "Failed to process password reset request" });
  }
};

exports.resetPassword = async (req, res) => {
  let input;
  try {
    input = ResetPasswordSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid password reset details",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const tokenHash = hashToken(input.token);
    const passwordHash = await hashPassword(input.password);

    const user = await User.findOneAndUpdate(
      {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: { $gt: new Date() },
      },
      {
        $set: {
          passwordHash,
          passwordResetTokenHash: null,
          passwordResetExpiresAt: null,
        },
        $inc: { tokenVersion: 1 },
      },
      { new: true }
    ).lean();

    if (!user) {
      return res.status(400).json({
        message: "This password reset link is invalid or has expired.",
      });
    }

    await RefreshSession.updateMany(
      { user: user._id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );

    clearAuthCookies(res);
    return res.status(200).json({
      message: "Password updated. Please sign in with your new password.",
    });
  } catch (error) {
    logger.error({ err: error }, "auth.reset_password_failed");
    captureException(error, { tags: { area: "auth" } });
    return res.status(500).json({ message: "Failed to reset password" });
  }
};
