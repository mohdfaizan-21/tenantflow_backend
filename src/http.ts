import type { RequestHandler, ErrorRequestHandler } from "express";
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function missing(): never {
  throw new HttpError(404, "NOT_FOUND", "Resource not found.");
}
export function invalidSession(): never {
  throw new HttpError(401, "INVALID_SESSION", "Please sign in again.");
}

export const handleError: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  let error: HttpError;
  if (err instanceof HttpError) error = err;
  else if (err instanceof ZodError || err.type === "entity.parse.failed")
    error = new HttpError(
      400,
      "INVALID_INPUT",
      "Check the request fields and values.",
    );
  else if (err.type === "entity.too.large")
    error = new HttpError(413, "BODY_TOO_LARGE", "Request body is too large.");
  else if (err.code === "23505")
    error = new HttpError(409, "CONFLICT", "That name is already in use.");
  else if (err.code === "23503")
    error = new HttpError(404, "NOT_FOUND", "Resource not found.");
  else {
    console.error(
      "Unexpected request failure",
      res.locals.requestId,
      err.name,
      err.code,
    );
    error = new HttpError(
      500,
      "INTERNAL_ERROR",
      "Request could not be completed.",
    );
  }
  res
    .status(error.status)
    .json({ error: { code: error.code, message: error.message } });
};

export const platformOnly: RequestHandler = (_req, res, next) => {
  if (res.locals.actor.role !== "super_admin")
    throw new HttpError(403, "ROLE_FORBIDDEN", "Platform access required.");
  next();
};
