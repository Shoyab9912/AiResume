import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export function generateAccessToken(userId: string, email: string): string {
  return jwt.sign(
    { userId, email },
    env.ACCESS_TOKEN_SECRET,
    { expiresIn: "15m" },
  );
}

export function generateRefreshToken(userId: string): string {
  return jwt.sign(
    { userId },
    env.REFRESH_TOKEN_SECRET,
    { expiresIn: "7d" },
  );
}