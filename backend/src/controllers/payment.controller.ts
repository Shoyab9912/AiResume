import crypto from "node:crypto";
import { Response } from "express";
import Razorpay from "razorpay";
import { Payment, PaymentPlan, PaymentStatus } from "../models/payment.model.js";
import { User } from "../models/user.model.js";
import { PAYMENT_PLANS } from "../config/plans.js";
import asyncHandler from "../utils/asyncHandler.js";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from "../utils/errors.js";
import { AuthenticatedRequest } from "../middlewares/auth.middleware.js";
import { ApiResponse } from "../utils/ApiResponse.js";

const instance = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID!,
  key_secret: process.env.RAZORPAY_KEY_SECRET!,
});

const MAX_KEY_LENGTH = 36;

const isDuplicateKeyError = (err: unknown): boolean =>
  typeof err === "object" &&
  err !== null &&
  "code" in err &&
  (err as { code?: number }).code === 11000;

const createCheckoutResponse = (payment: {
  orderId: string;
  amount: number;
  currency: string;
}) => ({
  key: process.env.RAZORPAY_KEY_ID,
  orderId: payment.orderId,
  amount: payment.amount,
  currency: payment.currency,
});

const sendCheckout = (
  res: Response,
  status: number,
  payment: { orderId: string; amount: number; currency: string },
) =>
  res
    .status(status)
    .json(new ApiResponse(status, "", createCheckoutResponse(payment)));

export const checkout = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?._id;
    const { plan } = req.body;
    const headerIdempotencyKey = req.headers["idempotency-key"];

    if (!userId) {
      throw new UnauthorizedError("Authentication required");
    }

    if (
      !headerIdempotencyKey ||
      Array.isArray(headerIdempotencyKey) ||
      !headerIdempotencyKey.trim() ||
      headerIdempotencyKey.trim().length > MAX_KEY_LENGTH
    ) {
      throw new BadRequestError(
        `Valid Idempotency-Key header (max ${MAX_KEY_LENGTH} chars) is required`,
      );
    }

    const idempotencyKey = headerIdempotencyKey.trim();

    if (!Object.values(PaymentPlan).includes(plan)) {
      throw new BadRequestError("Invalid payment plan");
    }

    const validatedPlan = plan as PaymentPlan;
    const selectedPlan = PAYMENT_PLANS[validatedPlan];

    if (!selectedPlan) {
      throw new BadRequestError("Unsupported payment plan");
    }

    const amount: number = selectedPlan.amount;
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new Error(`Invalid configured amount for plan ${validatedPlan}`);
    }

    const user = await User.findById(userId);
    if (!user) {
      throw new NotFoundError("User not found");
    }

    if (user.hasProAccess()) {
      throw new ConflictError("User already subscribed");
    }

    // Resume an existing unpaid Razorpay order for the same plan & amount
    const openPayment = await Payment.findOne({
      userId,
      plan: validatedPlan,
      amount,
      orderId: { $ne: null },
      status: { $in: [PaymentStatus.CREATED, PaymentStatus.FAILED] },
    }).sort({ createdAt: -1 });

    if (openPayment?.orderId) {
      return sendCheckout(res, 200, {
        orderId: openPayment.orderId,
        amount: openPayment.amount,
        currency: openPayment.currency,
      });
    }

    const attemptId = crypto.randomUUID();
    let payment;

    // Atomic claim via unique index on { userId, idempotencyKey }
    try {
      payment = await Payment.create({
        userId,
        idempotencyKey,
        plan: validatedPlan,
        amount,
        currency: "INR",
        status: PaymentStatus.INITIATING,
        attemptId,
      });
    } catch (err: unknown) {
      if (!isDuplicateKeyError(err)) throw err;

      const existing = await Payment.findOne({ userId, idempotencyKey }).lean();

      if (!existing) {
        throw new ConflictError("Unable to initialize checkout request");
      }

      if (existing.plan !== validatedPlan || existing.amount !== amount) {
        throw new ConflictError("Idempotency key reused with different payload");
      }

      if (existing.status === PaymentStatus.CAPTURED) {
        throw new ConflictError("Payment already completed");
      }

      if (
        existing.orderId &&
        (existing.status === PaymentStatus.CREATED ||
          existing.status === PaymentStatus.FAILED)
      ) {
        return sendCheckout(res, 200, {
          orderId: existing.orderId,
          amount: existing.amount,
          currency: existing.currency,
        });
      }

      if (existing.status === PaymentStatus.FAILED) {
        throw new ConflictError(
          "Previous checkout attempt failed. Please retry.",
        );
      }

      throw new ConflictError("Checkout request already in progress");
    }

    try {
      const order = await instance.orders.create({
        amount,
        currency: "INR",
        receipt: payment._id.toString(),
        notes: {
          userId: userId.toString(),
          plan: validatedPlan,
        },
      });

      // Fence: only the attempt that still owns the claim can finalize it
      const updatedPayment = await Payment.findOneAndUpdate(
        {
          _id: payment._id,
          attemptId,
          status: PaymentStatus.INITIATING,
        },
        {
          $set: { orderId: order.id, status: PaymentStatus.CREATED },
          $unset: { attemptId: 1 },
        },
        { returnDocument: "after", runValidators: true },
      );

      if (!updatedPayment?.orderId) {
        throw new ConflictError(
          "Checkout state changed unexpectedly. Please retry.",
        );
      }

      return sendCheckout(res, 201, {
        orderId: updatedPayment.orderId,
        amount: updatedPayment.amount,
        currency: updatedPayment.currency,
      });
    } catch (error) {
      await Payment.updateOne(
        {
          _id: payment._id,
          attemptId,
          status: PaymentStatus.INITIATING,
        },
        {
          $set: { status: PaymentStatus.FAILED },
          $unset: { attemptId: 1 },
        },
      );

      throw error;
    }
  },
);