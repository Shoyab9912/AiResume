import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import axios from "axios";
import toast from "react-hot-toast";

import { paymentApi } from "../api/payment";
import type { CheckoutPayload, CheckoutResponse, User } from "../types";
import { extractErrorMessage } from "../utils/error";

interface RazorpayFailureResponse {
  error?: {
    description?: string;
    code?: string;
    reason?: string;
  };
}

let razorpayScriptPromise: Promise<void> | null = null;

function loadRazorpayScript(): Promise<void> {
  if ("Razorpay" in window) {
    return Promise.resolve();
  }

  if (!razorpayScriptPromise) {
    razorpayScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");

      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;

      script.onload = () => resolve();

      script.onerror = () => {
        razorpayScriptPromise = null;
        reject(new Error("Failed to load Razorpay SDK"));
      };

      document.body.appendChild(script);
    });
  }

  return razorpayScriptPromise;
}

function getOptimisticExpiry(
  plan: CheckoutPayload["plan"],
  currentSubscription?: string | Date | null,
): string {
  const now = new Date();
  const existing = currentSubscription ? new Date(currentSubscription) : null;
  const base = existing && existing > now ? existing : now;

  base.setMonth(base.getMonth() + (plan === "monthly" ? 1 : 6));
  return base.toISOString();
}

export const usePaymentMutations = () => {
  const queryClient = useQueryClient();
  const idempotencyKeyRef = useRef<string | null>(null);

  const checkoutMutation = useMutation<
    CheckoutResponse,
    unknown,
    CheckoutPayload
  >({
    mutationFn: async (payload) => {
      if (!idempotencyKeyRef.current) {
        idempotencyKeyRef.current = crypto.randomUUID();
      }

      return paymentApi.checkout(payload, idempotencyKeyRef.current);
    },

    retry: (failureCount, error) => {
      const status = axios.isAxiosError(error)
        ? error.response?.status
        : (error as { status?: number })?.status;

      if (status && status >= 400 && status < 500) {
        return false;
      }

      return failureCount < 2;
    },
  });

  const startPayment = async (payload: CheckoutPayload) => {
    if (checkoutMutation.isPending) {
      return;
    }

    try {
      await loadRazorpayScript();
    } catch {
      toast.error(
        "Payment gateway failed to load. Please disable ad blockers and refresh.",
      );
      return;
    }

    try {
      const order = await checkoutMutation.mutateAsync(payload);
      
      const razorpay = new window.Razorpay({
        key: order.key,
        amount: order.amount,
        currency: order.currency,
        name: "Nova Forge",
        description:
          payload.plan === "monthly"
            ? "Nova Forge AI Monthly Plan"
            : "Nova Forge Six Month Plan",
        order_id: order.orderId,

        handler: () => {
          idempotencyKeyRef.current = null;

          queryClient.setQueryData<User | null>(["authUser"], (oldUser) => {
            if (!oldUser) return oldUser;
            return {
              ...oldUser,
              subscription: getOptimisticExpiry(
                payload.plan,
                oldUser.subscription,
              ),
            };
          });

          setTimeout(() => {
            queryClient.invalidateQueries({
              queryKey: ["authUser"],
            });
          }, 3000);
        },

        modal: {
          ondismiss: () => {
            idempotencyKeyRef.current = null;
            toast("Payment cancelled");
          },
        },

        theme: {
          color: "#6366f1",
        },
      });

      razorpay.on("payment.failed", (response: RazorpayFailureResponse) => {
        toast.error(
          response.error?.description ?? "Payment failed. Please try again.",
        );
        idempotencyKeyRef.current = null;
      });

      razorpay.open();
    } catch (error) {
      toast.error(extractErrorMessage(error));
      idempotencyKeyRef.current = null;
    }
  };

  return {
    checkoutMutation,
    startPayment,
  };
};