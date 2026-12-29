import { type CookieOptions, type Response } from "express";
import {
  generateAccessToken,
  generateRefreshToken,
} from "./jwt.js";

const ACCESS_COOKIE = "access_token";
const REFRESH_COOKIE = "refresh_token";

const COOKIE_SECURE = process.env.NODE_ENV === "production";

function createCookieOptions(maxAge: number): CookieOptions {
  return {
    httpOnly: true,
    secure: COOKIE_SECURE,
    sameSite: "lax",
    path: "/",
    maxAge,
  };
}

export function setAuthCookies(
  res: Response,
  userId: string,
  email: string,
  existingRefreshToken?: string,
) {
  const accessToken = generateAccessToken(userId, email);
  const refreshToken = existingRefreshToken ?? generateRefreshToken(userId);

  const accessMaxAge = 15 * 60 * 1000;
  const refreshMaxAge = 7 * 24 * 60 * 60 * 1000;

  res.cookie(ACCESS_COOKIE, accessToken, createCookieOptions(accessMaxAge));
  res.cookie(REFRESH_COOKIE, refreshToken, createCookieOptions(refreshMaxAge));

  return { accessToken, refreshToken };
}

export function clearAuthCookies(res: Response) {
  const clearOptions: CookieOptions = {
    secure: COOKIE_SECURE,
    sameSite: "lax",
    path: "/",
  };

  res.clearCookie(ACCESS_COOKIE, clearOptions);
  res.clearCookie(REFRESH_COOKIE, clearOptions);
}

export { ACCESS_COOKIE, REFRESH_COOKIE };