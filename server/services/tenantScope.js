const mongoose = require("mongoose");
const Business = require("../models/Business");

function notFoundError(message) {
  const error = new Error(message);
  error.statusCode = 404;
  return error;
}

async function getOwnedBusinessIds(userId) {
  return Business.find({ owner: userId }).distinct("_id");
}

async function findOwnedBusiness(userId, businessId) {
  if (!mongoose.isValidObjectId(businessId)) {
    return null;
  }

  return Business.findOne({ _id: businessId, owner: userId })
    .select("_id refundPolicy")
    .lean();
}

async function resolveTenantBusinessIds(userId, businessId) {
  if (businessId) {
    const business = await findOwnedBusiness(userId, businessId);
    if (!business) {
      throw notFoundError("Business not found");
    }
    return [business._id];
  }

  return getOwnedBusinessIds(userId);
}

module.exports = {
  getOwnedBusinessIds,
  findOwnedBusiness,
  resolveTenantBusinessIds,
};
