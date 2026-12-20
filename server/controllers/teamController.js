const mongoose = require("mongoose");
const { z, ZodError } = require("zod");
const Business = require("../models/Business");
const User = require("../models/User");
const WorkspaceInvite = require("../models/WorkspaceInvite");
const { generateOpaqueToken, hashToken } = require("../services/auth");
const { getAppBaseUrl } = require("../services/authMailer");
const { logger } = require("../services/logger");
const { captureException } = require("../services/sentry");

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const InviteSchema = z.strictObject({
  email: z
    .string()
    .trim()
    .email("Valid email is required")
    .max(254)
    .transform((v) => v.toLowerCase()),
  role: z.enum(["owner", "member"]).default("member"),
});

const AcceptInviteSchema = z.strictObject({
  token: z.string().trim().min(16, "Invalid invite token").max(256),
});

function isBusinessOwner(business, userId) {
  if (!business || !userId) return false;
  if (String(business.owner) === String(userId)) return true;
  return (business.members || []).some(
    (m) => String(m.user) === String(userId) && m.role === "owner"
  );
}

function isBusinessMember(business, userId) {
  if (isBusinessOwner(business, userId)) return true;
  return (business.members || []).some(
    (m) => String(m.user) === String(userId)
  );
}

async function sendInviteEmail({ to, businessName, inviterName, token }) {
  const url = `${getAppBaseUrl()}/settings?invite=${encodeURIComponent(token)}`;
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.AUTH_EMAIL_FROM?.trim();

  if (apiKey && from) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: `You're invited to ${businessName} on Compliq`,
        text: `${inviterName} invited you to join ${businessName} on Compliq.\n\nAccept your invite (valid for 7 days):\n${url}`,
      }),
    });
    if (!response.ok) {
      throw new Error(`Invite email failed (${response.status})`);
    }
    return { delivered: true, mode: "resend" };
  }

  if (process.env.NODE_ENV !== "test") {
    logger.info({ to, businessName, url }, "team.invite_dev_link");
  }
  return { delivered: true, mode: "console", inviteUrl: url };
}

exports.getTeam = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid business ID" });
  }

  try {
    const business = await Business.findById(req.params.id)
      .select("_id owner name members")
      .lean();

    if (!business || !isBusinessMember(business, req.user.id)) {
      return res.status(404).json({ message: "Business not found" });
    }

    const memberIds = [
      String(business.owner),
      ...(business.members || []).map((m) => String(m.user)),
    ];
    const uniqueIds = [...new Set(memberIds)];
    const users = await User.find({ _id: { $in: uniqueIds } })
      .select("_id name email role")
      .lean();
    const userMap = new Map(users.map((u) => [String(u._id), u]));

    const members = [];
    const ownerUser = userMap.get(String(business.owner));
    if (ownerUser) {
      members.push({
        id: String(ownerUser._id),
        name: ownerUser.name,
        email: ownerUser.email,
        role: "owner",
        isPrimaryOwner: true,
      });
    }

    for (const m of business.members || []) {
      if (String(m.user) === String(business.owner)) continue;
      const u = userMap.get(String(m.user));
      if (!u) continue;
      members.push({
        id: String(u._id),
        name: u.name,
        email: u.email,
        role: m.role,
        isPrimaryOwner: false,
        joinedAt: m.joinedAt,
      });
    }

    const invites = isBusinessOwner(business, req.user.id)
      ? await WorkspaceInvite.find({
          business: business._id,
          acceptedAt: null,
          expiresAt: { $gt: new Date() },
        })
          .select("_id email role expiresAt createdAt")
          .sort({ createdAt: -1 })
          .lean()
      : [];

    return res.status(200).json({
      role: isBusinessOwner(business, req.user.id) ? "owner" : "member",
      members,
      invites: invites.map((inv) => ({
        id: String(inv._id),
        email: inv.email,
        role: inv.role,
        expiresAt: inv.expiresAt,
        createdAt: inv.createdAt,
      })),
    });
  } catch (error) {
    logger.error({ err: error }, "team.get_failed");
    captureException(error, { tags: { area: "team" } });
    return res.status(500).json({ message: "Failed to load team" });
  }
};

exports.createInvite = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid business ID" });
  }

  let input;
  try {
    input = InviteSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({
        message: error.issues[0]?.message || "Invalid invite details",
        errors: error.issues,
      });
    }
    throw error;
  }

  try {
    const business = await Business.findById(req.params.id)
      .select("_id owner name members")
      .lean();

    if (!business) {
      return res.status(404).json({ message: "Business not found" });
    }
    if (!isBusinessOwner(business, req.user.id)) {
      return res
        .status(403)
        .json({ message: "Only workspace owners can invite team members" });
    }

    const rawToken = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);

    const invite = await WorkspaceInvite.create({
      business: business._id,
      email: input.email,
      role: input.role,
      tokenHash: hashToken(rawToken),
      invitedBy: req.user.id,
      expiresAt,
    });

    try {
      await sendInviteEmail({
        to: input.email,
        businessName: business.name,
        inviterName: req.user.name,
        token: rawToken,
      });
    } catch (mailError) {
      logger.error({ err: mailError }, "team.invite_email_failed");
    }

    return res.status(201).json({
      invite: {
        id: String(invite._id),
        email: invite.email,
        role: invite.role,
        expiresAt: invite.expiresAt,
      },
      inviteUrl:
        process.env.NODE_ENV !== "production"
          ? `${getAppBaseUrl()}/settings?invite=${encodeURIComponent(rawToken)}`
          : undefined,
    });
  } catch (error) {
    logger.error({ err: error }, "team.invite_create_failed");
    captureException(error, { tags: { area: "team" } });
    return res.status(500).json({ message: "Failed to create invite" });
  }
};

exports.acceptInvite = async (req, res) => {
  let input;
  try {
    input = AcceptInviteSchema.parse(req.body);
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ message: "Invalid invite token" });
    }
    throw error;
  }

  try {
    const invite = await WorkspaceInvite.findOne({
      tokenHash: hashToken(input.token),
      acceptedAt: null,
      expiresAt: { $gt: new Date() },
    }).lean();

    if (!invite) {
      return res
        .status(400)
        .json({ message: "This invite link is invalid or has expired." });
    }

    const business = await Business.findById(invite.business)
      .select("_id owner name members")
      .lean();
    if (!business) {
      return res.status(404).json({ message: "Workspace no longer exists" });
    }

    const alreadyMember = isBusinessMember(business, req.user.id);
    if (!alreadyMember) {
      await Business.updateOne(
        { _id: business._id },
        {
          $push: {
            members: {
              user: req.user.id,
              role: invite.role,
              invitedBy: invite.invitedBy,
              joinedAt: new Date(),
            },
          },
        }
      );
    }

    await WorkspaceInvite.updateOne(
      { _id: invite._id },
      { $set: { acceptedAt: new Date() } }
    );

    return res.status(200).json({
      message: `Joined ${business.name} as ${invite.role}.`,
      businessId: String(business._id),
    });
  } catch (error) {
    logger.error({ err: error }, "team.invite_accept_failed");
    captureException(error, { tags: { area: "team" } });
    return res.status(500).json({ message: "Failed to accept invite" });
  }
};

exports.revokeInvite = async (req, res) => {
  if (
    !mongoose.isValidObjectId(req.params.id) ||
    !mongoose.isValidObjectId(req.params.inviteId)
  ) {
    return res.status(400).json({ message: "Invalid ID" });
  }

  try {
    const business = await Business.findById(req.params.id)
      .select("_id owner members")
      .lean();
    if (!business) {
      return res.status(404).json({ message: "Business not found" });
    }
    if (!isBusinessOwner(business, req.user.id)) {
      return res
        .status(403)
        .json({ message: "Only workspace owners can revoke invites" });
    }

    await WorkspaceInvite.deleteOne({
      _id: req.params.inviteId,
      business: business._id,
    });

    return res.status(200).json({ message: "Invite revoked" });
  } catch (error) {
    logger.error({ err: error }, "team.invite_revoke_failed");
    captureException(error, { tags: { area: "team" } });
    return res.status(500).json({ message: "Failed to revoke invite" });
  }
};

exports.removeMember = async (req, res) => {
  if (
    !mongoose.isValidObjectId(req.params.id) ||
    !mongoose.isValidObjectId(req.params.memberUserId)
  ) {
    return res.status(400).json({ message: "Invalid ID" });
  }

  try {
    const business = await Business.findById(req.params.id)
      .select("_id owner members")
      .lean();
    if (!business) {
      return res.status(404).json({ message: "Business not found" });
    }
    if (!isBusinessOwner(business, req.user.id)) {
      return res
        .status(403)
        .json({ message: "Only workspace owners can remove members" });
    }
    if (String(business.owner) === String(req.params.memberUserId)) {
      return res
        .status(400)
        .json({ message: "Cannot remove the primary workspace owner" });
    }

    await Business.updateOne(
      { _id: business._id },
      { $pull: { members: { user: req.params.memberUserId } } }
    );

    return res.status(200).json({ message: "Member removed" });
  } catch (error) {
    logger.error({ err: error }, "team.member_remove_failed");
    captureException(error, { tags: { area: "team" } });
    return res.status(500).json({ message: "Failed to remove member" });
  }
};

module.exports.isBusinessOwner = isBusinessOwner;
module.exports.isBusinessMember = isBusinessMember;
